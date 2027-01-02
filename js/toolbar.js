// Werkzeugleiste mit dem Streifen für die Optionen des gewählten Werkzeugs.
import { cssColor } from './svg.js';
import { MSG } from './messages.js';

export const icon = (paths) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" '
  + `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

// Wird hauptsächlich mit dem Finger bedient?
export const isTouch = () => window.matchMedia('(pointer: coarse)').matches;

export const TOOLS = [
  { name: 'hand', label: 'Hand', icon: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11V4a1.5 1.5 0 0 1 3 0v7V5.5a1.5 1.5 0 0 1 3 0V12v-3a1.5 1.5 0 0 1 3 0v6c0 3.9-2.7 6.5-6.5 6.5-3 0-4.6-1.3-6.1-3.8L4.3 13.900a1.6 1.6 0 0 1 2.6-1.800L8 13.500"/>' },
  { name: 'text', label: 'Text', icon: '<path d="M5 7V4.500h14V7M12 4.500v15M9 19.500h6"/>' },
  { name: 'mark', label: 'Häkchen und Kreuz', icon: '<path d="M3 12.500l4 4.500 6-9M15 13l6 6M21 13l-6 6"/>' },
  { name: 'signature', label: 'Unterschrift', icon: '<path d="M3 17c3-1 6.500-10.500 4.500-11.500S5 13 8 14s3-3 4.500-2.500S13 15 15 14.500s2-1.500 3-1.500 1.500 1 3 1M3 20.500h18"/>' },
  { name: 'photo', label: 'Foto', icon: '<path d="M4 8a1.500 1.500 0 0 1 1.500-1.500H8L9.500 4h5L16 6.500h2.500A1.500 1.500 0 0 1 20 8v10a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 18z"/><circle cx="12" cy="13" r="3.5"/>' },
  { name: 'highlight', label: 'Leuchtstift', icon: '<path d="M9 15l-2-2L16.500 3.500a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2L11 17l-2-2zM7 13l-1 4 2 2 4-1M3 21.500h18"/>' },
  { name: 'note', label: 'Bemerkung', icon: '<path d="M4 5.500A1.500 1.500 0 0 1 5.500 4h13A1.500 1.500 0 0 1 20 5.500v10a1.500 1.500 0 0 1-1.500 1.500H11l-5 4v-4h-.500A1.500 1.500 0 0 1 4 15.500zM8 9h8M8 12.500h5"/>' },
  { name: 'cloud', label: 'Änderungswolke', icon: '<path d="M7 18.500a3.500 3.500 0 0 1-1.500-6.700 4 4 0 0 1 4-5.300 4.500 4.500 0 0 1 8 2 3.600 3.600 0 0 1 .500 7 3.300 3.300 0 0 1-5 2.500 4 4 0 0 1-6 .500z"/>' },
  { name: 'line', label: 'Linie', icon: '<path d="M5 19L19 5"/>' },
  { name: 'arrow', label: 'Pfeil', icon: '<path d="M5 19L19 5M10 5h9v9"/>' },
  { name: 'rect', label: 'Rechteck', icon: '<rect x="4" y="6" width="16" height="12" rx="1"/>' },
  { name: 'ellipse', label: 'Kreis oder Oval', icon: '<ellipse cx="12" cy="12" rx="9" ry="7"/>' },
  { name: 'ink', label: 'Freihand', icon: '<path d="M4 20l1-4L16 5a2.100 2.100 0 0 1 3 3L8 19zM14 7l3 3"/>' },
  { name: 'underline', label: 'Unterstreichen', icon: '<path d="M7 4v7a5 5 0 0 0 10 0V4M5 20.500h14"/>' },
  { name: 'strike', label: 'Durchstreichen', icon: '<path d="M16.500 6.500C15.500 5 14 4.200 12 4.200c-2.600 0-4.500 1.400-4.500 3.500 0 1 .400 1.800 1.200 2.400M4 12.500h16M15.500 14c.700.600 1 1.300 1 2.300 0 2.100-1.900 3.500-4.500 3.500-2.100 0-3.800-.900-4.700-2.500"/>' },
  { name: 'measure', label: 'Messen und Masse', icon: '<path d="M3 16.500L16.500 3 21 7.500 7.500 21zM6.500 13l2.500 2.500M9.500 10l1.500 1.500M12.500 7l2.500 2.500M15.500 4l1.500 1.500"/>' },
];

// Optionen je Werkzeug. Mehrere Knöpfe mit demselben key sind eine Auswahl;
// ohne value ist es ein Befehl. editing: nur, solange ein Text bearbeitet wird;
// touch: nur auf Geräten mit Touch-Bedienung. hidden: noch nicht zu sehen.
// Was von den Werten (values von setOptions) abhängt, ist eine Funktion davon:
// label; text statt html (die Beschriftung); when (ob der Knopf dasteht);
// pressed (Schalter: an oder aus); off (grau, ein Klick wird trotzdem gemeldet,
// damit der Grund gesagt werden kann); busy (der Zustand steht noch nicht fest).
const swatch = (label, color) => ({
  key: 'color', value: color, label, html: `<span class="swatch" style="background:${cssColor(color)}"></span>`,
});

const LINE_COLORS = [swatch('Rot', [0.85, 0, 0]), swatch('Schwarz', [0, 0, 0])];

const SHAPE_OPTIONS = [
  swatch('Schwarz', [0, 0, 0]),
  swatch('Rot', [0.85, 0, 0]),
  swatch('Blau', [0, 0.2, 0.7]),
  swatch('Grün', [0, 0.5, 0.2]),
  ...[1, 2, 4].map((width) => ({ key: 'width', value: width, label: `Stärke ${width} pt`, html: `${width} pt` })),
];

const CLOUD_STYLE = [
  swatch('Rot', [0.85, 0, 0]),
  swatch('Blau', [0, 0.2, 0.7]),
  swatch('Grün', [0, 0.5, 0.2]),
  swatch('Schwarz', [0, 0, 0]),
  // Vielfache der Strichstärke, die sich nach dem Zoom richtet.
  { key: 'width', value: 1, label: 'dünn', html: 'dünn' },
  { key: 'width', value: 2, label: 'dick', html: 'dick' },
];

const CLOUD_OPTIONS = [
  ...CLOUD_STYLE,
  { key: 'label', value: true, label: 'Wolke mit Beschriftung', html: 'mit Text' },
  { key: 'label', value: 'arrow', label: 'Wolke mit Pfeil und Textfeld', html: 'mit Pfeil' },
  { key: 'label', value: false, label: 'Wolke ohne Beschriftung', html: 'ohne Text' },
];

const TEXT_STYLE = [
  swatch('Schwarz', [0, 0, 0]),
  swatch('Blau', [0, 0.2, 0.7]),
  swatch('Rot', [0.85, 0, 0]),
  ...[8, 10, 12, 14, 18, 24].map((size) => ({ key: 'size', value: size, label: `Grösse ${size}`, html: String(size) })),
];

// Einrasten: lines ist null, solange die Linien der Seite gelesen werden, dann
// 'some', 'none' (Scan) oder 'tooMany'.
const SNAP_OFF = { none: MSG.SNAP_NO_LINES, tooMany: MSG.SNAP_TOO_MANY };

const MEASURE_OPTIONS = [
  { key: 'kind', value: 'distance', label: 'Strecke', html: 'Strecke' },
  // Kommen mit Schritt 2.
  { key: 'kind', value: 'chain', label: 'Kettenmass', html: 'Kette', hidden: true },
  { key: 'kind', value: 'area', label: 'Fläche', html: 'Fläche', hidden: true },
  { key: 'kind', value: 'angle', label: 'Winkel', html: 'Winkel', hidden: true },
  // scale: der Massstab der Seite, wie er anzuzeigen ist, oder null.
  { key: 'scale', label: ({ scale }) => (scale ? `Massstab: ${scale}` : 'Massstab festlegen'), text: ({ scale }) => scale ?? 'Massstab festlegen' },
  { key: 'correct', label: 'Massstab korrigieren', html: 'Korrigieren', when: ({ scale }) => Boolean(scale) },
  {
    key: 'snap',
    label: ({ lines }) => SNAP_OFF[lines] ?? MSG.SNAP_ON,
    html: 'Einrasten',
    pressed: ({ snap, lines }) => Boolean(snap) && !SNAP_OFF[lines],
    off: ({ lines }) => Boolean(SNAP_OFF[lines]),
    busy: ({ lines }) => lines === null,
  },
  swatch('Rot', [0.85, 0, 0]),
  swatch('Schwarz', [0, 0, 0]),
  swatch('Blau', [0, 0.2, 0.7]),
  swatch('Grün', [0, 0.5, 0.2]),
  ...[1, 2].map((width) => ({ key: 'width', value: width, label: `Stärke ${width} pt`, html: `${width} pt` })),
];

// Ein gewähltes Mass: Einheit, Nachkommastellen, sein eigener Massstab, Aussehen.
const DECIMALS = ['Keine Nachkommastelle', '1 Nachkommastelle', '2 Nachkommastellen', '3 Nachkommastellen'];
const SELECTED_MEASURE = [
  { key: 'unit', value: 'm', label: 'Meter', html: 'm' },
  { key: 'unit', value: 'cm', label: 'Zentimeter', html: 'cm' },
  { key: 'unit', value: 'mm', label: 'Millimeter', html: 'mm' },
  ...DECIMALS.map((label, decimals) => ({ key: 'decimals', value: decimals, label, html: (0).toFixed(decimals) })),
  { key: 'scale', label: ({ scale }) => `Massstab dieses Masses: ${scale}`, text: ({ scale }) => scale },
  ...MEASURE_OPTIONS.filter(({ key }) => key === 'color' || key === 'width'),
  ...[8, 10, 12, 14, 18, 24].map((size) => ({ key: 'size', value: size, label: `Grösse ${size}`, html: String(size) })),
];

const OPTIONS = {
  measure: MEASURE_OPTIONS,
  'selected-measure': SELECTED_MEASURE,
  cloud: CLOUD_OPTIONS,
  // für ein gewähltes Element, siehe main.js
  'selected-cloud': CLOUD_STYLE,
  'selected-text': TEXT_STYLE,
  line: SHAPE_OPTIONS,
  arrow: SHAPE_OPTIONS,
  rect: SHAPE_OPTIONS,
  ellipse: SHAPE_OPTIONS,
  ink: SHAPE_OPTIONS,
  highlight: [
    swatch('Gelb', [1, 0.92, 0.23]),
    swatch('Grün', [0.55, 0.9, 0.45]),
    swatch('Rosa', [1, 0.6, 0.8]),
    swatch('Blau', [0.5, 0.8, 1]),
  ],
  underline: LINE_COLORS,
  strike: LINE_COLORS,
  text: [
    { key: 'today', label: 'Heutiges Datum einfügen', html: 'Heute', editing: true },
    ...TEXT_STYLE,
  ],
  photo: [
    { key: 'choose', label: 'Fotos wählen', html: 'Fotos wählen' },
    { key: 'capture', label: 'Foto aufnehmen', html: 'Aufnehmen', touch: true },
  ],
  mark: [
    { key: 'kind', value: 'check', label: 'Häkchen', html: icon('<path d="M4 12.500l5.500 6L20 5.500"/>') },
    { key: 'kind', value: 'cross', label: 'Kreuz', html: icon('<path d="M5.500 5.500l13 13M18.500 5.500l-13 13"/>') },
  ],
};

// Auf dem iPhone liegt die Bildschirmtastatur über der Seite, ohne dass diese
// kleiner wird: --keyboard sagt, wie weit die untere Leiste ausweichen muss.
function followKeyboard(root) {
  const view = window.visualViewport;
  const update = () => {
    const covered = view.scale > 1.01 ? 0 : window.innerHeight - view.height - view.offsetTop;
    root.style.setProperty('--keyboard', `${Math.max(0, covered)}px`);
  };
  view?.addEventListener('resize', update);
  view?.addEventListener('scroll', update);
}

// onTool(name) nach einem Klick auf ein Werkzeug (der Aufrufer ruft dann
// setOptions), onOption(key, value) nach einem Klick auf eine Option.
export function createToolbar(root, { onTool, onOption }) {
  const options = document.createElement('div');
  options.className = 'tool-options';
  options.hidden = true;
  options.setAttribute('role', 'group');
  options.setAttribute('aria-label', 'Optionen');
  // Ein Klick auf eine Option lässt den Fokus im Eingabefeld.
  options.addEventListener('mousedown', (event) => event.preventDefault());
  const row = document.createElement('div');
  row.className = 'tool-row';
  row.setAttribute('role', 'toolbar');
  row.setAttribute('aria-label', 'Werkzeuge');

  const buttons = TOOLS.map((tool) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.tool = tool.name;
    button.title = tool.label;
    button.setAttribute('aria-label', tool.label);
    button.innerHTML = icon(tool.icon);
    button.addEventListener('click', () => {
      setActive(tool.name);
      onTool(tool.name);
    });
    row.append(button);
    return button;
  });
  root.replaceChildren(options, row);
  followKeyboard(root);

  let shown = null; // Name der Optionen, die gerade dastehen
  // Eine Anzeige vor den Optionen, etwa der laufende Wert beim Messen.
  const note = document.createElement('output');
  note.className = 'tool-note';

  function setNote(text) {
    note.textContent = text ?? '';
    if (!text) note.remove();
    else if (note.parentNode !== options) options.prepend(note);
  }

  function setActive(name) {
    for (const button of buttons) {
      const active = button.dataset.tool === name;
      button.setAttribute('aria-pressed', String(active));
      // Auf schmalen Bildschirmen ist die Leiste gescrollt.
      if (active) button.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }

  // values: gewählte Werte je key. editing: wird gerade ein Text bearbeitet?
  // floating: der Streifen schwebt, statt die Seiten zu verschieben.
  function setOptions(name, values = {}, { editing = false, floating = false } = {}) {
    const items = (OPTIONS[name] ?? [])
      .filter((item) => !item.hidden && (!item.touch || isTouch()) && (!item.when || item.when(values)));
    const scrolled = options.scrollLeft;
    // Werden dieselben Optionen neu gebaut, bleibt der Fokus auf seinem Knopf.
    const focused = name === shown && options.contains(document.activeElement) ? document.activeElement : null;
    const sameKey = () => [...options.querySelectorAll(`[data-option="${focused.dataset.option}"]`)];
    const place = focused ? sameKey().indexOf(focused) : -1;
    shown = name;
    const entries = items.map((item) => {
      const button = document.createElement('button');
      const label = typeof item.label === 'function' ? item.label(values) : item.label;
      button.type = 'button';
      button.dataset.option = item.key;
      button.title = label;
      button.setAttribute('aria-label', label);
      if (item.text) button.textContent = item.text(values);
      else button.innerHTML = item.html;
      button.disabled = Boolean(item.editing) && !editing;
      if (item.pressed) button.setAttribute('aria-pressed', String(item.pressed(values)));
      if (item.off) button.setAttribute('aria-disabled', String(item.off(values)));
      if (item.busy) button.setAttribute('aria-busy', String(item.busy(values)));
      return { item, button };
    });
    const mark = (key, value) => {
      for (const { item, button } of entries) {
        if (item.key !== key || item.value === undefined) continue;
        button.setAttribute('aria-pressed', String(JSON.stringify(item.value) === JSON.stringify(value)));
      }
    };
    for (const { item, button } of entries) {
      mark(item.key, values[item.key]);
      button.addEventListener('click', () => {
        mark(item.key, item.value);
        onOption(item.key, item.value);
      });
    }
    options.replaceChildren(...(note.textContent ? [note] : []), ...entries.map(({ button }) => button));
    options.hidden = items.length === 0;
    options.classList.toggle('floating', floating);
    options.scrollLeft = scrolled;
    if (focused) sameKey()[place]?.focus();
  }

  setActive('hand');
  return { setActive, setOptions, setNote };
}
