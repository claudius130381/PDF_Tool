const tests = [];
const failures = [];
const pending = []; // Ergebnisse asynchroner assertThrows-Aufrufe
let failedTests = 0;
let otherFailures = 0; // Fehler ausserhalb eines Tests (Import, nicht abgefangen)
let finished = false;
const skipped = []; // Tests, die dieser Browser nicht ausführen kann

class Skip extends Error {}

// Bricht den Test ab, ohne dass er als Fehler zählt: dieser Browser kann ihn nicht ausführen.
export function skip(reason) {
  throw new Skip(reason);
}

// Auf Modulebene, damit auch Fehler beim Import der Testdateien zählen.
window.addEventListener('error', (event) => fail('Nicht abgefangen', event.error ?? event.message));
window.addEventListener('unhandledrejection', (event) => fail('Nicht abgewartet', event.reason));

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
  assert(typeof codeOrText === 'string' && codeOrText !== '', 'assertThrows braucht codeOrText');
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
    return track(result.then(() => { throw missing(); }, check));
  }
  throw missing();
}

// Merkt sich das Ergebnis, damit run() es auch ohne await des Aufrufers abwartet.
// Hat der Aufrufer selbst abgewartet, meldet run() den Fehler nicht ein zweites Mal.
function track(promise) {
  const entry = { awaited: false };
  entry.settled = promise.then(() => null, (error) => ({ error }));
  pending.push(entry);
  return {
    then(onFulfilled, onRejected) {
      entry.awaited = true;
      return promise.then(onFulfilled, onRejected);
    },
  };
}

async function drainPending() {
  const errors = [];
  for (const entry of pending.splice(0)) {
    const failure = await entry.settled;
    if (failure && !entry.awaited) errors.push(failure.error);
  }
  return errors;
}

// Ein Fehler, der zu keinem Test gehört.
export function fail(name, error) {
  otherFailures += 1;
  record(name, error);
}

function record(name, error) {
  failures.push(`${name}: ${error?.message ?? error}`);
  if (finished) render(); // Auch späte Fehler müssen sichtbar werden.
}

function render() {
  const failed = failedTests + otherFailures;
  document.querySelector('#summary').textContent = failed === 0
    ? `ALLE BESTANDEN: ${tests.length}${skipped.length > 0 ? `, davon ${skipped.length} hier nicht ausführbar` : ''}`
    : `FEHLER: ${failed} von ${tests.length + otherFailures}`;
  const lines = [...failures, ...skipped.map((text) => `Nicht ausführbar: ${text}`)];
  document.querySelector('#failures').replaceChildren(...lines.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
}

// Führt alle angemeldeten Tests nacheinander aus und schreibt das Ergebnis in die Seite.
// body[data-done] wird erst gesetzt, wenn alles abgewartet ist.
export async function run() {
  for (const { name, fn } of tests) {
    // Bei einer Zeitüberschreitung meldet run.sh diesen Stand.
    document.querySelector('#summary').textContent = `läuft: ${name}`;
    const errors = [];
    try {
      await fn();
    } catch (error) {
      if (error instanceof Skip) skipped.push(`${name}: ${error.message}`);
      else errors.push(error);
    }
    errors.push(...await drainPending());
    if (errors.length > 0) failedTests += 1;
    for (const error of errors) {
      console.error(name, error);
      record(name, error);
    }
  }
  // Aufrufe ausserhalb eines Tests oder nach dessen Ende.
  for (const error of await drainPending()) fail('Nicht abgewartet', error);
  // Späte unhandledrejection-Ereignisse noch mitzählen.
  await new Promise((resolve) => setTimeout(resolve, 0));

  if (tests.length === 0 && otherFailures === 0) fail('Testlauf', 'keine Tests gefunden');

  finished = true;
  render();
  document.body.dataset.done = 'true';
}
