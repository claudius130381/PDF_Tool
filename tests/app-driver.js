// Bedient die echte App (index.html) in einem Rahmen; die Rahmenbreite gilt
// für die Media-Queries. Auch für die Entwicklungsseite tests/app.html.
export async function until(condition, what, timeout = 20_000) {
  const end = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`Zeitüberschreitung: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export async function loadApp({ width, height }) {
  const frame = document.createElement('iframe');
  Object.assign(frame.style, { width, height, border: 0, display: 'block' });
  frame.style.width = typeof width === 'number' ? `${width}px` : width;
  frame.style.height = typeof height === 'number' ? `${height}px` : height;
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  frame.src = new URL('../index.html', import.meta.url).href;
  document.body.append(frame);
  await loaded; // Modulskripte sind dann ausgeführt
  return { frame, win: frame.contentWindow, doc: frame.contentDocument, remove: () => frame.remove() };
}

// Wie eine Auswahl im Datei-Dialog.
export async function chooseFile({ win, doc }, file) {
  const transfer = new win.DataTransfer();
  transfer.items.add(new win.File([await file.arrayBuffer()], file.name, { type: file.type }));
  const input = doc.querySelector('#file');
  input.files = transfer.files;
  input.dispatchEvent(new win.Event('change'));
}
