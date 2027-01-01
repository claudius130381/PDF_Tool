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

// Öffnet die Bytes in der echten App und wartet auf die erste Zeichnung.
export async function openInApp(bytes, { width = 1000, height = 1700, name = 'a.pdf' } = {}) {
  const app = await loadApp({ width, height });
  await chooseFile(app, new File([bytes], name, { type: 'application/pdf' }));
  await until(() => app.doc.querySelector('canvas.base')?.width > 0, 'gezeichnet');
  return app;
}

// Ein Finger oder die Maus: Zeigerereignisse wie vom Browser, mit dem jeweils
// obersten Element als Ziel. Koordinaten im Fenster der App.
export function pointer({ win, doc }, { pointerType = 'mouse', pointerId = 1, isPrimary = true } = {}) {
  let target = null;
  const send = (type, [x, y], init = {}) => {
    const event = new win.PointerEvent(type, {
      bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerType, pointerId, isPrimary,
      button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, ...init,
    });
    target.dispatchEvent(event);
    return event;
  };
  const self = {
    down(at) {
      target = doc.elementFromPoint(...at);
      send('pointerdown', at);
      // Wie im Browser verliert ein Feld den Fokus, wenn man daneben klickt.
      if (pointerType === 'mouse' && !target.closest('input, textarea, button')) doc.activeElement?.blur();
      return self;
    },
    move(at) { send('pointermove', at); return self; },
    up(at) {
      send('pointerup', at);
      const over = doc.elementFromPoint(...at);
      if (target.isConnected && target === over) over.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, clientX: at[0], clientY: at[1] }));
      return self;
    },
    cancel(at) { send('pointercancel', at); return self; },
    tap: (at) => self.down(at).up(at),
    drag(from, to) {
      const middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
      return self.down(from).move(middle).move(to).up(to);
    },
  };
  return self;
}
