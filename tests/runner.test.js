import { test, assertEqual, assertThrows } from './runner.js';

test('assertEqual vergleicht Werte', () => {
  assertEqual(1 + 1, 2);
});

test('assertThrows erkennt den erwarteten Fehler', () => {
  assertThrows(() => { throw new Error('x'); }, 'x');
});
