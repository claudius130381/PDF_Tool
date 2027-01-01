import { test, assert, assertEqual, assertThrows } from './runner.js';
import { outputName, saveBytes } from '../js/save.js';

test('Name', () => { assertEqual(outputName('Plan.pdf'), 'Plan-bearbeitet.pdf'); assertEqual(outputName('Plan.PDF'), 'Plan-bearbeitet.pdf');
  assertEqual(outputName('Plan-bearbeitet.pdf'), 'Plan-bearbeitet.pdf'); assertEqual(outputName('Plan'), 'Plan-bearbeitet.pdf'); });

const bytes = new Uint8Array([37, 80, 68, 70]);
const domError = (name) => new DOMException('x', name);

// Nachgebaute Fähigkeiten des Browsers; log hält fest, was aufgerufen wurde.
function fake({ picker, share, canShare = true, writeError } = {}) {
  const log = [];
  const env = {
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

// Nach langem Export gilt der Klick nicht mehr als Benutzeraktion.
test('Dialog oder Teilen verweigert: Download', async () => {
  const [result, log] = await run({ picker: 'NotAllowedError', share: 'NotAllowedError' });
  assertEqual(result, 'downloaded');
  assertEqual(log.map(([step]) => step), ['picker', 'share', 'download']);
});

test('Ohne Angabe gelten die Fähigkeiten des Browsers', () => {
  assert(saveBytes.length === 2, 'Aufruf mit (bytes, name)');
});
