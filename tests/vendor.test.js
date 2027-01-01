import { test, assert } from './runner.js';

test('pdf-lib lässt sich laden', async () => {
  const lib = await import('../vendor/pdf-lib/pdf-lib.esm.min.js');
  assert(typeof lib.PDFDocument.create === 'function');
});

test('pdf.js lässt sich laden', async () => {
  const lib = await import('../vendor/pdfjs/pdf.min.mjs');
  assert(typeof lib.getDocument === 'function');
  assert(lib.version === '4.10.38', lib.version);
});
