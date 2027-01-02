import { test, assertEqual, assertThrows } from './runner.js';
import { outputName, saveBytes, savesBySharing } from '../js/save.js';

test('Name', () => { assertEqual(outputName('Plan.pdf'), 'Plan-bearbeitet.pdf'); assertEqual(outputName('Plan.PDF'), 'Plan-bearbeitet.pdf');
  assertEqual(outputName('Plan-bearbeitet.pdf'), 'Plan-bearbeitet.pdf'); assertEqual(outputName('Plan'), 'Plan-bearbeitet.pdf'); });

const bytes = new Uint8Array([37, 80, 68, 70]);
const domError = (name) => new DOMException('x', name);

// Nachgebaute Fähigkeiten des Browsers; log hält fest, was aufgerufen wurde.
function fake({ picker, share, canShare = true, writeError, touch = true } = {}) {
  const log = [];
  const env = {
    touch,
    download: (blob, name) => log.push(['download', blob.type, blob.size, name]),
  };
  if (picker !== undefined) {
    env.showSaveFilePicker = async (options) => {
      log.push(['picker', options.suggestedName]);
      if (picker !== 'ok') throw domError(picker);
      return {
        createWritable: async () => ({
          write: async (data) => {
            if (writeError) throw domError(writeError);
            log.push(['write', data.length]);
          },
          close: async () => log.push(['close']),
          abort: async () => log.push(['abort']),
        }),
      };
    };
  }
  if (share !== undefined) {
    env.canShare = () => canShare;
    env.share = async ({ files: [file] }) => {
      log.push(['share', file.name, file.type, file.size]);
      if (share !== 'ok') throw domError(share);
    };
  }
  return { env, log };
}

const run = async (options) => {
  const { env, log } = fake(options);
  return [await saveBytes(bytes, 'a.pdf', env), log];
};

test('Speichern-Dialog hat Vorrang und schreibt die Datei', async () => {
  assertEqual(await run({ picker: 'ok', share: 'ok' }),
    ['saved', [['picker', 'a.pdf'], ['write', 4], ['close']]]);
});

test('Speichern-Dialog abgebrochen: nichts weiter', async () => {
  assertEqual(await run({ picker: 'AbortError', share: 'ok' }), ['cancelled', [['picker', 'a.pdf']]]);
});

test('Schreibfehler wird gemeldet und die Datei verworfen', async () => {
  const { env, log } = fake({ picker: 'ok', writeError: 'QuotaExceededError' });
  await assertThrows(() => saveBytes(bytes, 'a.pdf', env), 'x');
  assertEqual(log, [['picker', 'a.pdf'], ['abort']]);
});

test('Ohne Speichern-Dialog: Teilen', async () => {
  assertEqual(await run({ share: 'ok' }), ['shared', [['share', 'a.pdf', 'application/pdf', 4]]]);
});

test('Teilen abgebrochen: kein Download', async () => {
  const [result, log] = await run({ share: 'AbortError' });
  assertEqual([result, log.length], ['cancelled', 1]);
});

test('Teilen nicht erlaubt (canShare): Download', async () => {
  assertEqual(await run({ share: 'ok', canShare: false }),
    ['downloaded', [['download', 'application/pdf', 4, 'a.pdf']]]);
});

test('Ohne beides: Download', async () => {
  assertEqual((await run())[0], 'downloaded');
});

test('savesBySharing: nur ohne Speichern-Dialog und wenn Dateien teilbar sind', () => {
  const by = (options) => savesBySharing(fake(options).env);
  assertEqual([by({ share: 'ok' }), by({ picker: 'ok', share: 'ok' }), by({ share: 'ok', canShare: false }), by()],
    [true, false, false, false]);
});

// Verweigert der Browser (Klick verfallen), wird nichts heimlich heruntergeladen.
for (const [what, options, steps] of [
  ['Speichern-Dialog', { picker: 'NotAllowedError', share: 'ok' }, ['picker']],
  ['Speichern-Dialog (SecurityError)', { picker: 'SecurityError' }, ['picker']],
  ['Teilen', { share: 'NotAllowedError' }, ['share']],
]) {
  test(`${what} verweigert: Fehler REFUSED, kein Download`, async () => {
    const { env, log } = fake(options);
    await assertThrows(() => saveBytes(bytes, 'a.pdf', env), 'REFUSED');
    assertEqual(log.map(([step]) => step), steps);
  });
}

// Setzt Eigenschaften des Browsers für die Dauer von fn.
async function withBrowser(stubs, fn) {
  const saved = stubs.map(([target, name]) => [target, name, Object.getOwnPropertyDescriptor(target, name)]);
  for (const [target, name, value] of stubs) {
    Object.defineProperty(target, name, { value, configurable: true, writable: true });
  }
  try {
    return await fn();
  } finally {
    for (const [target, name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(target, name, descriptor);
      else delete target[name];
    }
  }
}

test('Ohne env: Download mit Dateinamen und lesbarer blob:-URL', async () => {
  const clicks = [];
  function click() {
    clicks.push({ name: this.download, href: this.href, content: fetch(this.href).then((r) => r.arrayBuffer()) });
  }
  const result = await withBrowser([
    [window, 'showSaveFilePicker', undefined],
    [navigator, 'canShare', undefined],
    [HTMLAnchorElement.prototype, 'click', click],
  ], () => saveBytes(bytes, 'a.pdf'));
  assertEqual([result, clicks.length, clicks[0].name, clicks[0].href.startsWith('blob:')],
    ['downloaded', 1, 'a.pdf', true]);
  assertEqual([...new Uint8Array(await clicks[0].content)], [...bytes]);
  // Der Browser liest erst nach dem Klick: die URL darf noch nicht weg sein.
  assertEqual((await (await fetch(clicks[0].href)).arrayBuffer()).byteLength, 4);
});

test('Ohne env: Teilen über navigator.share', async () => {
  const shared = [];
  const result = await withBrowser([
    [window, 'showSaveFilePicker', undefined],
    [navigator, 'maxTouchPoints', 5],
    [navigator, 'canShare', () => true],
    [navigator, 'share', async ({ files: [file] }) => shared.push(file.name)],
  ], () => saveBytes(bytes, 'a.pdf'));
  assertEqual([result, shared], ['shared', ['a.pdf']]);
});

test('Am Mac (kein Touch) wird nicht geteilt: die Datei wird heruntergeladen', async () => {
  assertEqual(await run({ share: 'ok', touch: false }), ['downloaded', [['download', 'application/pdf', 4, 'a.pdf']]]);
  assertEqual(savesBySharing(fake({ share: 'ok', touch: false }).env), false);
});
