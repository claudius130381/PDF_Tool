// Änderungswolke: Geometrie des Rands und Export.
import { test, assert, assertEqual, assertClose } from './runner.js';
import { cloudArcs } from '../js/cloudpath.js';
import { exportPdf } from '../js/export/index.js';
import { createState } from '../js/model.js';
import { makeTextPdf } from './fixtures.js';
import { annotsOf, textItemsOf } from './pdf-reader.js';

const cloud = (text) => ({
  id: 'el-1', pageId: 'p1', type: 'cloud', rect: [100, 500, 240, 570], color: [0.85, 0, 0], width: 1,
  label: { x: 246, y: 570, text, size: 12 },
});
const exported = async (element, options) => (
  (await exportPdf({ ...createState(await makeTextPdf(1), 'a.pdf', 1), elements: [element] }, options)).bytes);

test('Anzahl Bögen', () => { assertEqual(cloudArcs([0, 0, 140, 70], 14).length, 10 + 5 + 10 + 5); });
test('Mindestens zwei je Kante', () => { assertEqual(cloudArcs([0, 0, 10, 10], 14).length, 8); });
test('geschlossen', () => {
  const a = cloudArcs([0, 0, 140, 70], 14);
  assertClose(a[0].from, [0, 70]);
  assertClose(a[a.length - 1].to, [0, 70]);
  for (let i = 1; i < a.length; i++) assertClose(a[i].from, a[i - 1].to);
});
test('Radius', () => { assertClose(cloudArcs([0, 0, 140, 70], 14)[0].r, 7); });

test('Export: Polygon und FreeText als zwei Anmerkungen', async () => {
  const annots = await annotsOf(await exported(cloud('Rev. B')), 0);
  assertEqual(annots.map((a) => [a.subtype, a.hasAppearance]), [['Polygon', true], ['FreeText', true]]);
  assertEqual(annots[1].contentsObj.str, 'Rev. B');
});

test('Export mit flatten: keine Anmerkung, Text im Seiteninhalt', async () => {
  const bytes = await exported(cloud('Rev. B'), { flatten: true });
  assertEqual((await annotsOf(bytes, 0)).length, 0);
  assert((await textItemsOf(bytes, 0)).some((item) => item.str === 'Rev. B'), 'Beschriftung fehlt');
});

test('Export ohne Beschriftung: nur das Polygon', async () => {
  const annots = await annotsOf(await exported(cloud('')), 0);
  assertEqual(annots.map((a) => a.subtype), ['Polygon']);
});
