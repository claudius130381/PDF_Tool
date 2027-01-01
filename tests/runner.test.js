import { test, assert, assertEqual, assertClose, assertThrows } from './runner.js';

// Bewusst ohne assertThrows: die Helfer sollen sich nicht selbst prüfen.
function thrown(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('kein Fehler geworfen');
}

// run.sh meldet diesen Stand bei einer Zeitüberschreitung.
test('Während ein Test läuft, nennt die Seite seinen Namen', () => {
  assertEqual(document.querySelector('#summary').textContent, 'läuft: Während ein Test läuft, nennt die Seite seinen Namen');
});

test('assertEqual vergleicht Werte', () => {
  assertEqual(1 + 1, 2);
});

test('assertThrows erkennt den erwarteten Fehler', () => {
  assertThrows(() => { throw new Error('x'); }, 'x');
});

test('assert wirft bei unerfüllter Bedingung', () => {
  thrown(() => assert(false));
});

test('assertEqual wirft bei Abweichung', () => {
  thrown(() => assertEqual(1, 2));
  thrown(() => assertEqual({ a: [1] }, { a: [2] }));
});

test('assertClose wirft bei abweichender Zahl', () => {
  thrown(() => assertClose(1, 1.02));
  thrown(() => assertClose(NaN, 0));
});

test('assertClose wirft bei abweichendem Array', () => {
  thrown(() => assertClose([1, 2], [1, 3]));
  thrown(() => assertClose([1], [1, 2]));
});

test('assertThrows wirft, wenn fn nicht wirft', () => {
  thrown(() => assertThrows(() => {}, 'x'));
});

test('assertThrows wirft bei falschem Fehler', () => {
  thrown(() => assertThrows(() => { throw new Error('y'); }, 'x'));
});

test('assertThrows wirft asynchron bei Abweichung', async () => {
  for (const fn of [async () => {}, async () => { throw new Error('y'); }]) {
    let error;
    try {
      await assertThrows(fn, 'x');
    } catch (caught) {
      error = caught;
    }
    assert(error, 'kein Fehler geworfen');
  }
});

test('assertThrows lehnt fehlendes oder leeres codeOrText ab', () => {
  for (const codeOrText of [undefined, null, '']) {
    const error = thrown(() => assertThrows(() => { throw new Error('undefined null'); }, codeOrText));
    assert(error.message.includes('codeOrText'), error.message);
  }
});
