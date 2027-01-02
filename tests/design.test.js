// Design „PDF-Werk“: Name, Farben und Kontraste in beiden Darstellungen.
import { test, assert, assertEqual } from './runner.js';
import { makeFormPdf } from './fixtures.js';
import { loadApp, openInApp } from './app-driver.js';

const ROOT = new URL('../', import.meta.url);
const text = async (path) => (await fetch(new URL(path, ROOT), { cache: 'no-store' })).text();
const css = await text('css/app.css');

// --- Farben aus den CSS-Variablen ---

const variables = (block) => Object.fromEntries(
  [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim().toLowerCase()]),
);
const [light, darkOnly] = [...css.matchAll(/:root\s*\{([^}]*)\}/g)].map(([, block]) => variables(block));
const MODES = { hell: light, dunkel: { ...light, ...darkOnly } };

function parse(value) {
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/)?.[1];
  if (hex) {
    const long = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    return [0, 2, 4].map((i) => parseInt(long.slice(i, i + 2), 16)).concat(1);
  }
  const rgb = value.match(/^rgb\((\d+) (\d+) (\d+)(?: \/ (\d+)%)?\)$/);
  assert(rgb, `Farbe nicht lesbar: ${value}`);
  return [...rgb.slice(1, 4).map(Number), rgb[4] === undefined ? 1 : rgb[4] / 100];
}

const over = (top, below) => top.slice(0, 3).map((v, i) => v * top[3] + below[i] * (1 - top[3])).concat(1);

function luminance(color) {
  const [r, g, b] = color.slice(0, 3).map((v) => v / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// 'accent-soft/bar' heisst: die halb durchsichtige Farbe liegt auf der Leiste.
function color(mode, name) {
  const layers = name.split('/').map((part) => {
    assert(mode[part] || part.startsWith('#'), `Variable fehlt: --${part}`);
    return parse(mode[part] ?? part);
  });
  return layers.reduceRight((below, top) => over(top, below));
}

const SURFACES = ['bg', 'bar', 'sheet'];
const states = SURFACES.flatMap((s) => [s, `hover/${s}`, `accent-soft/${s}`]);
// [Vordergrund, Hintergrund, mindestens]
const PAIRS = [
  ...states.flatMap((s) => [['text', s, 4.5], ['muted', s, 4.5], ['accent', s, 4.5], ['control-line', s, 3]]),
  ['on-accent', 'accent', 4.5],
  ['error-text', 'error-bg', 4.5],
  ['error-text', 'hover/error-bg', 4.5],
  ['#ffffff', 'control-line', 3], // Knopf des ausgeschalteten Schalters
  ['on-page', '#ffffff', 4.5], // Rahmen und Griffe auf der weissen Seite
  ['on-page', 'field/#ffffff', 3], // Fokusrahmen auf den getönten Feldern
  ['#000000', 'field/#ffffff', 4.5],
  ['field-line/#ffffff', '#ffffff', 3],
];

for (const [name, mode] of Object.entries(MODES)) {
  test(`Kontraste ${name}`, () => {
    const low = PAIRS
      .map(([front, back, least]) => ({ front, back, least, ratio: contrast(color(mode, front), color(mode, back)) }))
      .filter(({ ratio, least }) => ratio < least);
    assertEqual(low.map(({ front, back, ratio }) => `${front} auf ${back}: ${ratio.toFixed(2)}`), []);
  });
}

test('Die freigegebenen Farben', () => {
  const pick = ({ bg, text: ink, accent }) => [bg, ink, accent];
  assertEqual(pick(MODES.hell), ['#f4f6f8', '#16202b', '#16324f']);
  assertEqual(pick(MODES.dunkel), ['#111a24', '#f4f6f8', '#f5c542']);
  assertEqual([MODES.dunkel.bar, MODES.dunkel['on-accent']], ['#1a2633', '#16202b']);
  assert(!/0a5fd1|4c9bff|10 95 209|76 155 255/i.test(css), 'altes Blau im Stylesheet');
});

test('Name, Logo und Kopf der Seite', async () => {
  const html = new DOMParser().parseFromString(await text('index.html'), 'text/html');
  assertEqual([html.title, html.querySelector('#start h1').textContent.trim()], ['PDF-Werk', 'PDF-Werk']);
  const themes = [...html.querySelectorAll('meta[name="theme-color"]')].map((el) => [el.media, el.content.toLowerCase()]);
  assertEqual(themes, [
    ['(prefers-color-scheme: light)', MODES.hell.bg], ['(prefers-color-scheme: dark)', MODES.dunkel.bg],
  ]);
  assertEqual(html.querySelector('link[rel="icon"]').getAttribute('href'), 'icons/logo.svg');
});

test('Startseite und gewähltes Werkzeug in der echten App', async () => {
  const app = await loadApp({ width: 800, height: 700 });
  const { doc, win } = app;
  try {
    const logo = doc.querySelector('#start img');
    await logo.decode();
    assert(logo.naturalWidth > 0, 'Logo fehlt');
    const probe = doc.body.appendChild(doc.createElement('i'));
    const resolved = (name) => {
      probe.style.color = `var(--${name})`;
      return win.getComputedStyle(probe).color;
    };
    doc.querySelector('#tools').hidden = false;
    for (const button of [doc.querySelector('#open'), doc.querySelector('.tool-row [aria-pressed="true"]')]) {
      const style = win.getComputedStyle(button);
      assertEqual([style.backgroundColor, style.color], [resolved('accent'), resolved('on-accent')]);
    }
  } finally {
    app.remove();
  }
});

test('Fokusrahmen auf der weissen Seite ist auch im dunklen Modus zu sehen', async () => {
  const app = await openInApp(await makeFormPdf());
  const { doc, win } = app;
  try {
    for (const [name, value] of Object.entries(MODES.dunkel)) doc.documentElement.style.setProperty(`--${name}`, value);
    const ring = (el) => {
      el.focus();
      // Safari am Mac gibt Kästchen und Auswahlknöpfen ohne Systemeinstellung keinen Fokus.
      if (doc.activeElement !== el && /checkbox|radio/.test(el.type)) return null;
      assert(el.matches(':focus-visible'), `kein Fokus: ${el.className}`);
      const { outlineStyle, outlineColor } = win.getComputedStyle(el);
      assertEqual(outlineStyle, 'solid');
      return parse(outlineColor.replaceAll(',', ''));
    };
    const field = color(MODES.dunkel, 'field/#ffffff');
    for (const selector of ['input[type="checkbox"]', 'input[type="radio"]', '.form-signature', 'input[type="text"]', 'select']) {
      const seen = ring(doc.querySelector(`.formLayer ${selector}`));
      if (!seen) continue;
      const ratio = contrast(seen, field);
      assert(ratio >= 3, `${selector}: ${ratio.toFixed(2)}`);
    }
    // „Heute“ liegt auf einem eigenen, dunklen Grund.
    doc.querySelector('.formLayer [data-field="Datum"]').focus();
    const ratio = contrast(ring(doc.querySelector('.form-today')), color(MODES.dunkel, 'sheet'));
    assert(ratio >= 3, `Heute: ${ratio.toFixed(2)}`);
  } finally {
    app.remove();
  }
});
