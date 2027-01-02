import { test, assert, assertEqual, assertThrows, assertClose } from './runner.js';
import { openPdf, createViewer } from '../js/viewer.js';
import { createState, createStore } from '../js/model.js';
import { MSG } from '../js/messages.js';
import {
  makeTextPdf, makeRotatedPdf, makeFormPdf, makeScanPdf, makeLargePlanPdf, makePlanPdf, makeHeaderlessPdf, makeMiscountedPdf, makeTurnedPdf,
} from './fixtures.js';
import { getDocument, OPS } from '../vendor/pdfjs/pdf.min.mjs';
import { PDFDocument, PDFName } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const ascii = (text) => new TextEncoder().encode(text);

// Reines XFA-Formular: NeedsRendering, XFA-Daten und keine AcroForm-Felder.
async function makeXfaPdf() {
  const doc = await PDFDocument.create();
  doc.addPage();
  const xdp = '<?xml version="1.0"?><xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/">'
    + '<template xmlns="http://www.xfa.org/schema/xfa-template/3.0/"><subform name="f" layout="tb">'
    + '<pageSet><pageArea><contentArea w="500pt" h="700pt"/><medium short="595pt" long="842pt"/></pageArea></pageSet>'
    + '<subform><draw w="100pt" h="20pt"><value><text>XFA</text></value></draw></subform>'
    + '</subform></template></xdp:xdp>';
  const xfa = doc.context.register(doc.context.stream(xdp));
  doc.catalog.set(PDFName.of('AcroForm'), doc.context.obj({ Fields: [], XFA: xfa }));
  doc.catalog.set(PDFName.of('NeedsRendering'), doc.context.obj(true));
  return doc.save({ updateFieldAppearances: false });
}

// Minimales verschlüsseltes PDF, dessen Passwort nicht leer ist.
function makeLockedPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>',
    `<< /Filter /Standard /V 1 /R 2 /P -4 /O <${'11'.repeat(32)}> /U <${'22'.repeat(32)}> >>`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<${'33'.repeat(16)}> <${'33'.repeat(16)}>] >>\n`;
  pdf += `startxref\n${xref}\n%%EOF`;
  return ascii(pdf);
}

test('openPdf zählt die Seiten und lässt die Bytes unversehrt', async () => {
  const bytes = await makeTextPdf(3);
  const copy = bytes.slice();
  const doc = await openPdf(bytes);
  assertEqual(doc.pageCount, 3);
  assertEqual([bytes.byteLength, bytes.every((b, i) => b === copy[i])], [copy.byteLength, true]);
  await doc.pdf.destroy();
});

test('openPdf liefert Box und Drehung', async () => {
  const doc = await openPdf(await makeRotatedPdf());
  assertEqual(doc.pageInfo(0), { box: [10, 20, 605, 862], rotation: 90, userUnit: 1 });
  await doc.pdf.destroy();
});

test('openPdf: pageInfo liefert /UserUnit, versetzte /CropBox und Drehung des Plans', async () => {
  const doc = await openPdf((await makePlanPdf({ userUnit: 2, cropOffset: [30, 40], rotate: 90 })).bytes);
  assertEqual(doc.pageInfo(0), { box: [30, 40, 1221, 882], rotation: 90, userUnit: 2 });
  await doc.pdf.destroy();
  const plain = await openPdf((await makePlanPdf()).bytes);
  assertEqual(plain.pageInfo(0), { box: [0, 0, 1191, 842], rotation: 0, userUnit: 1 });
  await plain.pdf.destroy();
});

test('makePlanPdf: pdf.js liest alle Linien, auch die im Form-XObject', async () => {
  const doc = await openPdf((await makePlanPdf({ cropOffset: [30, 40] })).bytes);
  const { fnArray } = await (await doc.pdf.getPage(1)).getOperatorList();
  const count = (op) => fnArray.filter((fn) => fn === op).length;
  assertEqual(count(OPS.constructPath), 7);
  assertEqual(count(OPS.paintFormXObjectBegin), 1);
  await doc.pdf.destroy();
});

test('makePlanPdf: Enden und Kreuzungen im Benutzerraum, mit dem Blatt versetzt', async () => {
  const plain = await makePlanPdf();
  const moved = await makePlanPdf({ cropOffset: [30, 40] });
  assertEqual(plain.ends.length, 16);
  assertEqual(plain.crossings, [[400, 300]]);
  assertEqual(moved.crossings, [[430, 340]]);
  assertEqual(moved.ends, plain.ends.map(([x, y]) => [x + 30, y + 40]));
  assert(plain.ends.some(([x, y]) => x === 700 && y === 450), 'Ende der Linie im Form-XObject');
  assert(plain.ends.some(([x, y]) => x === 900 && y === 600), 'Ende der Linie unter cm');
});

test('openPdf: leere Datei ist kein PDF', async () => {
  await assertThrows(() => openPdf(new Uint8Array(0)), 'NOT_PDF');
});

test('openPdf: Text ist kein PDF', async () => {
  await assertThrows(() => openPdf(ascii('Hallo')), 'NOT_PDF');
});

test('openPdf: abgeschnittenes PDF ist kein PDF', async () => {
  const bytes = await makeTextPdf(1);
  await assertThrows(() => openPdf(bytes.slice(0, 200)), 'NOT_PDF');
});

test('openPdf: passwortgeschützt', async () => {
  await assertThrows(() => openPdf(makeLockedPdf()), 'PASSWORD');
});

test('openPdf: reines XFA-Formular', async () => {
  await assertThrows(async () => openPdf(await makeXfaPdf()), 'XFA');
});

for (const [what, make, shown] of [
  ['pdf-lib kann es nicht lesen', makeHeaderlessPdf, 2],
  ['andere Seitenzahl', makeMiscountedPdf, 1],
]) {
  test(`openPdf: nicht speicherbar, ${what}`, async () => {
    const bytes = await make();
    const { promise } = getDocument({ data: bytes.slice() });
    const pdf = await promise; // pdf.js allein zeigt es an
    assertEqual(pdf.numPages, shown);
    await pdf.destroy();
    await assertThrows(() => openPdf(bytes), 'UNSAVABLE');
  });
}

test('openPdf: /Rotate zählt als nächstes Vielfaches von 90', async () => {
  const angles = [];
  for (const rotate of [80, 100, 30, -80, 450, 359]) {
    const doc = await openPdf(await makeTurnedPdf(rotate));
    angles.push(doc.pageInfo(0).rotation);
    await doc.pdf.destroy();
  }
  assertEqual(angles, [90, 90, 0, 270, 90, 0]);
});

test('alle Fixtures lassen sich öffnen', async () => {
  const counts = [];
  for (const make of [makeFormPdf, makeScanPdf, makeLargePlanPdf, makeRotatedPdf, makeTextPdf]) {
    const doc = await openPdf(await make());
    counts.push(doc.pageCount);
    await doc.pdf.destroy();
  }
  assertEqual(counts, [2, 1, 1, 1, 3]);
});

test('makeFormPdf enthält die verlangten Felder', async () => {
  const doc = await openPdf(await makeFormPdf());
  const widgets = [];
  for (let i = 1; i <= doc.pageCount; i += 1) {
    widgets.push(...await (await doc.pdf.getPage(i)).getAnnotations());
  }
  assertEqual(widgets.map((w) => w.fieldName).sort(), ['Anrede', 'Anrede', 'Bemerkung', 'Datum',
    'Einverstanden', 'Land', 'Name', 'Nummer', 'Ort', 'Ort', 'Unterschrift']);
  const field = (name) => widgets.find((w) => w.fieldName === name);
  assertEqual([field('Nummer').readOnly, field('Nummer').fieldValue], [true, '4711']);
  assertEqual(field('Bemerkung').multiLine, true);
  assertEqual(field('Land').options.map((o) => o.exportValue), ['CH', 'DE', 'AT']);
  assertEqual(widgets.filter((w) => w.radioButton).map((w) => w.buttonValue).length, 2);
  assertEqual(field('Unterschrift').fieldType, 'Sig');
  await doc.pdf.destroy();
});

// Baut einen Viewer in einem sichtbaren Kasten von 616 × 500 CSS-Pixeln.
async function withViewer(bytes, run) {
  const opened = await openPdf(bytes);
  const store = createStore(createState(bytes, 'a.pdf', opened.pageCount));
  const container = document.createElement('div');
  container.style.cssText = 'width:616px;height:500px;overflow:auto;position:fixed;left:0;top:0';
  document.body.append(container);
  const viewer = createViewer(container, store, () => opened);
  try {
    await run({ viewer, store, container, opened });
  } finally {
    viewer.destroy();
    container.remove();
    await opened.pdf.destroy();
  }
}

const rendered = (viewer, pageId) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`Seite ${pageId} nicht gezeichnet`)), 20000);
  const off = viewer.onPageRendered((id) => {
    if (id !== pageId) return;
    clearTimeout(timer);
    off();
    resolve();
  });
});

const sections = (container) => [...container.querySelectorAll('section.page')];
const size = (el) => [parseFloat(el.style.width), parseFloat(el.style.height)];

test('Lässt sich eine Seite nicht zeichnen, steht es auf ihr, bis es gelingt', async () => {
  const { error } = console;
  console.error = () => {};
  try {
    await withViewer(await makeTextPdf(1), async ({ viewer, container, opened }) => {
      const page = await opened.pdf.getPage(1);
      const proto = Object.getPrototypeOf(page);
      const { render } = proto;
      const message = () => container.querySelector('.page-error');
      await rendered(viewer, 'p1');
      assertEqual(message(), null);
      try {
        proto.render = () => { throw new Error('Speicher'); };
        for (let i = 0; i < 2; i += 1) { // auch beim zweiten Mal nur eine Meldung
          viewer.refresh();
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assertEqual([container.querySelectorAll('.page-error').length, message().textContent], [1, MSG.PAGE_FAILED]);
      } finally {
        proto.render = render;
      }
      const done = rendered(viewer, 'p1');
      viewer.refresh();
      await done;
      assertEqual(message(), null);
    });
  } finally {
    console.error = error;
  }
});

test('createViewer: Aufbau der Seiten und eingepasste Breite', async () => {
  await withViewer(await makeTextPdf(2), async ({ viewer, container }) => {
    const pages = sections(container);
    assertEqual(pages.map((p) => p.dataset.pageId), ['p1', 'p2']);
    assertEqual([...pages[0].children].map((c) => `${c.localName}.${c.getAttribute('class')}`),
      ['canvas.base', 'canvas.detail', 'div.textLayer', 'div.formLayer', 'svg.overlay']);
    assert(viewer.pageElement('p2') === pages[1]);
    assertClose(viewer.transformFor('p1').width, size(pages[0])[0]);
    assert(container.scrollWidth <= container.clientWidth, 'breiter als das Fenster');
    await rendered(viewer, 'p1');
    const base = pages[0].querySelector('canvas.base');
    assert(base.width > 0 && base.height > 0, 'Basis leer');
  });
});

test('createViewer: Zoom wird auf 25 % bis 800 % begrenzt', async () => {
  await withViewer(await makeTextPdf(1), async ({ viewer, container }) => {
    viewer.setScale(100);
    assertEqual(viewer.getScale(), 8);
    viewer.setScale(0.01);
    assertEqual(viewer.getScale(), 0.25);
    viewer.setScale(2);
    assertClose(size(sections(container)[0]), [1190, 1684], 1);
  });
});

test('createViewer: transformFor liefert userUnit, die Ansicht bleibt in Punkten', async () => {
  await withViewer((await makePlanPdf({ userUnit: 2 })).bytes, async ({ viewer, container }) => {
    viewer.setScale(0.5);
    const transform = viewer.transformFor('p1');
    assertEqual(transform.userUnit, 2);
    assertEqual(viewer.transformFor('p1', 90).userUnit, 2);
    assertClose([transform.width, transform.height], [595.5, 421], 1e-9);
    assertClose(size(sections(container)[0]), [595.5, 421], 1);
    assertClose(transform.toScreen([100, 100]), [50, 371], 1e-9);
  });
  await withViewer(await makeTextPdf(1), async ({ viewer }) => {
    assertEqual(viewer.transformFor('p1').userUnit, 1);
  });
});

const pixel = (canvas, x, y) => [...canvas.getContext('2d').getImageData(Math.floor(x), Math.floor(y), 1, 1).data];
const isRed = ([r, g, b, a]) => r > 240 && g < 40 && b < 40 && a === 255;
const isWhite = ([r, g, b, a]) => r > 250 && g > 250 && b > 250 && a === 255;

test('renderRegion: Ausschnitt um einen Punkt, gedreht, versetzt und mit UserUnit', async () => {
  const { bytes } = await makePlanPdf({ cropOffset: [30, 40], userUnit: 2, rotate: 90, stroke: [1, 0, 0] });
  await withViewer(bytes, async ({ viewer }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 160;
    // Ecke (300, 100) des Rechtecks: Linien nach -x und nach +y. Um 90° gedreht
    // zeigt -x nach oben und +y nach rechts. 4 Pixel je Punkt.
    assertEqual(await viewer.renderRegion('p1', [330, 140], canvas, 4), true);
    assertEqual([canvas.width, canvas.height], [200, 160]);
    assert(isRed(pixel(canvas, 100, 80)), 'Mitte auf der Ecke');
    assert(isRed(pixel(canvas, 140, 80)), 'Linie nach rechts');
    assert(isRed(pixel(canvas, 100, 40)), 'Linie nach oben');
    assert(isWhite(pixel(canvas, 60, 80)), 'links frei');
    assert(isWhite(pixel(canvas, 100, 120)), 'unten frei');
    // Die Linie ist 1 Punkt breit: 4 Pixel.
    assert(isRed(pixel(canvas, 140, 79)) && isRed(pixel(canvas, 140, 81)), 'Linie 4 Pixel breit');
    assert(isWhite(pixel(canvas, 140, 76)) && isWhite(pixel(canvas, 140, 84)), 'neben der Linie frei');
    // 5 Punkte daneben.
    assertEqual(await viewer.renderRegion('p1', [335, 145], canvas, 4), true);
    assert(isWhite(pixel(canvas, 100, 80)), 'daneben weiss');
    assertEqual(await viewer.renderRegion('gibt-es-nicht', [0, 0], canvas, 4), false);
  });
});

test('renderRegion: ein neuer Auftrag für denselben Canvas bricht den laufenden ab', async () => {
  const { bytes } = await makePlanPdf({ stroke: [1, 0, 0] });
  await withViewer(bytes, async ({ viewer }) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 100;
    const other = document.createElement('canvas');
    other.width = other.height = 100;
    const first = viewer.renderRegion('p1', [200, 100], canvas, 4); // auf der Linie
    const second = viewer.renderRegion('p1', [200, 95], canvas, 4); // daneben
    const third = viewer.renderRegion('p1', [200, 100], other, 4); // anderer Canvas: läuft daneben
    assertEqual(await Promise.all([first, second, third]), [false, true, true]);
    assert(isWhite(pixel(canvas, 50, 50)), 'zeigt den zweiten Auftrag');
    assert(isRed(pixel(other, 50, 50)), 'der andere Canvas ist unberührt');
  });
});

test('createViewer: Detail-Ausschnitt bei 800 %', async () => {
  await withViewer(await makeLargePlanPdf(), async ({ viewer, container }) => {
    viewer.setScale(8);
    await rendered(viewer, 'p1');
    await new Promise((resolve) => setTimeout(resolve, 600));
    const [page] = sections(container);
    const base = page.querySelector('canvas.base');
    const detail = page.querySelector('canvas.detail');
    assert(base.width * base.height <= 5_000_000, 'Basis zu gross');
    assert(detail.width > 0 && detail.width * detail.height <= 5_000_000, 'Detail fehlt oder zu gross');
    assert(detail.getBoundingClientRect().width >= container.clientWidth - 24, 'Detail deckt den Ausschnitt nicht');
  });
});

test('createViewer: Drehen und Löschen im Modell wirken auf die Anzeige', async () => {
  await withViewer(await makeTextPdf(2), async ({ viewer, store, container }) => {
    viewer.setScale(1);
    const [w, h] = size(sections(container)[0]);
    store.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
    assertClose(size(sections(container)[0]), [h, w]);
    assertClose([viewer.transformFor('p1').width, viewer.transformFor('p1').height], [h, w]);
    store.dispatch({ type: 'movePage', pageId: 'p2', toIndex: 0 });
    assertEqual(sections(container).map((p) => p.dataset.pageId), ['p2', 'p1']);
    store.dispatch({ type: 'removePage', pageId: 'p2' });
    assertEqual(sections(container).map((p) => p.dataset.pageId), ['p1']);
    assertEqual(viewer.pageElement('p2'), null);
  });
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Hält alle ab jetzt begonnenen Zeichenaufträge der Seite offen, bis open() läuft.
function holdRenders(pageProxy) {
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  const render = pageProxy.render.bind(pageProxy);
  const held = { started: 0, open };
  pageProxy.render = (params) => {
    held.started += 1;
    const task = render(params);
    return { promise: gate.then(() => task.promise), cancel: () => task.cancel() };
  };
  return held;
}

function spyOnCleanup(pageProxy) {
  const cleanup = pageProxy.cleanup.bind(pageProxy);
  const results = [];
  pageProxy.cleanup = (...args) => {
    const done = cleanup(...args);
    results.push(done);
    return done;
  };
  return results;
}

test('createViewer: überholter Detail-Auftrag überschreibt den richtigen nicht', async () => {
  await withViewer(await makeLargePlanPdf(), async ({ viewer, container, opened }) => {
    viewer.setScale(8);
    await rendered(viewer, 'p1');
    await sleep(600);
    const [page] = sections(container);
    const detail = () => page.querySelector('canvas.detail');
    const shown = detail();
    assert(shown.width > 0, 'kein Detail');
    const held = holdRenders(await opened.pdf.getPage(1));

    const start = container.scrollLeft;
    container.scrollLeft = start + 3000;
    await sleep(400);
    assertEqual(held.started, 1, 'Detail-Auftrag für den neuen Ausschnitt:');
    container.scrollLeft = start;
    await sleep(400);
    held.open();
    await sleep(1000);
    assert(detail() === shown, `Detail wurde ersetzt, jetzt bei left ${detail().style.left}`);
  });
});

test('createViewer: Seite ausser Sicht gibt ihre pdf.js-Daten frei', async () => {
  await withViewer(await makeTextPdf(8), async ({ viewer, container, opened }) => {
    await rendered(viewer, 'p1');
    await sleep(400);
    const results = spyOnCleanup(await opened.pdf.getPage(1));
    viewer.scrollToPage('p8');
    await sleep(600);
    // Stehen bleibt nur eine grobe Vorschau.
    const left = sections(container)[0].querySelector('canvas.base');
    assert(left.width > 0 && left.width * left.height <= 210_000, `Vorschau ${left.width}×${left.height}`);
    assert(results.includes(true), `cleanup ohne Erfolg: ${JSON.stringify(results)}`);
  });
});

test('createViewer: cleanup wird nach dem Ende des abgebrochenen Auftrags wiederholt', async () => {
  await withViewer(await makeTextPdf(8), async ({ viewer, opened }) => {
    await rendered(viewer, 'p1');
    const proxy = await opened.pdf.getPage(1);
    const held = holdRenders(proxy);
    viewer.setScale(viewer.getScale() * 1.5);
    await sleep(400);
    assert(held.started > 0, 'kein offener Auftrag');
    const results = spyOnCleanup(proxy);
    viewer.scrollToPage('p8');
    await sleep(600);
    const before = results.length;
    assert(before > 0, 'kein cleanup beim Freigeben');
    held.open();
    await sleep(400);
    assert(results.length > before, 'kein cleanup nach dem Ende des Auftrags');
  });
});

test('createViewer: gezeichnet wird schon während des Scrollens, nicht erst in der Ruhe', async () => {
  await withViewer(await makeTextPdf(30), async ({ viewer, container }) => {
    await rendered(viewer, 'p1');
    const drawn = new Set();
    viewer.onPageRendered((id) => drawn.add(id));
    // Zwei Sekunden lang alle 16 ms weiter: die Anzeige kommt nie zur Ruhe.
    const end = container.scrollHeight - container.clientHeight;
    for (let step = 1; step <= 120; step += 1) {
      container.scrollTop = (end * step) / 120;
      await sleep(16);
    }
    assert(drawn.size >= 5, `während des Scrollens nur ${[...drawn]} gezeichnet`);
  });
});

test('createViewer: Seiten vor dem Fenster sind schon gezeichnet; zurück steht sofort die Vorschau', async () => {
  await withViewer(await makeTextPdf(12), async ({ viewer, container }) => {
    await rendered(viewer, 'p1');
    await sleep(800);
    const base = (i) => sections(container)[i].querySelector('canvas.base');
    // Das Fenster zeigt keine ganze Seite; die zweite ist trotzdem schon da.
    assert(base(1).width > 0, 'Seite 2 nicht im Voraus gezeichnet');
    const sharp = base(0).width;
    viewer.scrollToPage('p12');
    await sleep(800);
    container.scrollTop = 0;
    assert(base(0).width > 0 && base(0).width < sharp, 'keine Vorschau');
    await rendered(viewer, 'p1');
    assertEqual(base(0).width, sharp);
  });
});
