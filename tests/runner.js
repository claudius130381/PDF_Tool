const tests = [];
const failures = [];

export function test(name, fn) {
  tests.push({ name, fn });
}

export function assert(cond, msg = 'Bedingung nicht erfüllt') {
  if (!cond) throw new Error(msg);
}

export function assertEqual(actual, expected, msg = '') {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg} erwartet ${e}, erhalten ${a}`.trim());
}

export function assertClose(actual, expected, eps = 0.01) {
  const a = [actual].flat();
  const e = [expected].flat();
  const close = a.length === e.length && a.every((v, i) => Math.abs(v - e[i]) <= eps);
  assert(close, `erwartet ${JSON.stringify(expected)} ±${eps}, erhalten ${JSON.stringify(actual)}`);
}

// Der Fehler passt, wenn sein code gleich codeOrText ist oder seine Meldung ihn enthält.
// Gibt fn ein Promise zurück, muss der Aufrufer das Ergebnis abwarten (await).
export function assertThrows(fn, codeOrText) {
  const check = (error) => {
    const matches = error?.code === codeOrText || String(error?.message).includes(codeOrText);
    assert(matches, `falscher Fehler, erwartet „${codeOrText}“: ${error}`);
  };
  const missing = () => new Error(`kein Fehler, erwartet „${codeOrText}“`);
  let result;
  try {
    result = fn();
  } catch (error) {
    check(error);
    return;
  }
  if (typeof result?.then === 'function') {
    return result.then(() => { throw missing(); }, check);
  }
  throw missing();
}

export function fail(name, error) {
  failures.push(`${name}: ${error?.message ?? error}`);
}

// Führt alle angemeldeten Tests nacheinander aus und schreibt das Ergebnis in die Seite.
// body[data-done] wird erst gesetzt, wenn alles abgewartet ist.
export async function run() {
  window.addEventListener('unhandledrejection', (event) => fail('Nicht abgewartet', event.reason));

  for (const { name, fn } of tests) {
    try {
      await fn();
    } catch (error) {
      console.error(name, error);
      fail(name, error);
    }
  }
  // Späte unhandledrejection-Ereignisse noch mitzählen.
  await new Promise((resolve) => setTimeout(resolve, 0));

  if (tests.length === 0 && failures.length === 0) fail('Testlauf', 'keine Tests gefunden');

  const total = Math.max(tests.length, failures.length);
  document.querySelector('#summary').textContent = failures.length === 0
    ? `ALLE BESTANDEN: ${total}`
    : `FEHLER: ${failures.length} von ${total}`;
  document.querySelector('#failures').replaceChildren(...failures.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  document.body.dataset.done = 'true';
}
