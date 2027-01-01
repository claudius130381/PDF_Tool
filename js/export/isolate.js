// Was die App auf eine Seite schreibt, muss im unveränderten Koordinatensystem
// beginnen. pdf-lib klammert den bisherigen Inhalt dafür mit einem q/Q ein; das
// genügt nicht, wenn der Inhalt selbst mehr „q“ als „Q“ hat (oder umgekehrt).
import { PDFName } from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { contentsOf, decoded } from './content.js';

const codes = (text) => new Set([...text].map((char) => char.charCodeAt(0)));
const SPACE = codes('\0\t\n\f\r ');
const DELIMITERS = codes('()<>[]{}/%');
const [LF, CR] = [10, 13];
const [OPEN, CLOSE, BACKSLASH] = [40, 41, 92];
const [LESS, GREATER, SLASH, PERCENT] = [60, 62, 47, 37];
const [E, I] = [69, 73];
const AFTER_IMAGE = 12; // Bytes hinter „EI“, die nach Text aussehen müssen

const isRegular = (code) => code !== undefined && !SPACE.has(code) && !DELIMITERS.has(code);
const isText = (code) => (code >= 32 && code < 127) || SPACE.has(code);

// Die Stelle hinter den Daten eines eingebetteten Bilds, die bei at beginnen.
function skipImage(bytes, at) {
  for (let i = at; i < bytes.length; i += 1) {
    if (bytes[i] !== E || bytes[i + 1] !== I || !SPACE.has(bytes[i - 1]) || isRegular(bytes[i + 2])) continue;
    if (bytes.subarray(i + 2, i + 2 + AFTER_IMAGE).every(isText)) return i + 2;
  }
  return bytes.length;
}

function skipString(bytes, at) {
  let depth = 0;
  for (let i = at; i < bytes.length; i += 1) {
    if (bytes[i] === BACKSLASH) i += 1;
    else if (bytes[i] === OPEN) depth += 1;
    else if (bytes[i] === CLOSE) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return bytes.length;
}

function skipTo(bytes, at, ends) {
  let i = at;
  while (i < bytes.length && !ends.includes(bytes[i])) i += 1;
  return i;
}

// streams: die entpackten Ströme einer Seite, in ihrer Reihenfolge (aufzählbar).
// Liefert missing: so viele „Q“ fehlen am Ende; extra: so viele stehen ohne „q“ da.
export function unpaired(streams) {
  let depth = 0;
  let extra = 0;
  for (const bytes of streams) {
    let i = 0;
    while (i < bytes.length) {
      const code = bytes[i];
      if (code === PERCENT) i = skipTo(bytes, i, [LF, CR]);
      else if (code === OPEN) i = skipString(bytes, i);
      else if (code === LESS && bytes[i + 1] !== LESS) i = skipTo(bytes, i, [GREATER]) + 1;
      else if (code === LESS) i += 2;
      else if (!isRegular(code) && code !== SLASH) i += 1;
      else {
        const start = i;
        i += 1;
        while (isRegular(bytes[i])) i += 1;
        const word = i - start <= 2 ? String.fromCharCode(...bytes.subarray(start, i)) : '';
        if (word === 'q') depth += 1;
        else if (word === 'Q' && depth > 0) depth -= 1;
        else if (word === 'Q') extra += 1;
        else if (word === 'ID') i = skipImage(bytes, i + 1); // kommt nur in Bildern vor
      }
    }
  }
  return { missing: depth, extra };
}

const done = new WeakSet(); // schon behandelte Seiten

// Nach Aufruf beginnt alles, was an den Inhalt der Seite angehängt wird, im
// Ausgangszustand. Vor dem ersten Anhängen aufrufen. Ist der Inhalt nicht
// lesbar, bleibt es beim q/Q von pdf-lib.
export function isolateContent({ doc: { context }, node }) {
  if (done.has(node)) return;
  done.add(node);
  let found;
  try {
    found = unpaired(function* read() {
      for (const stream of contentsOf(node)) yield decoded(stream);
    }());
  } catch (error) {
    console.warn(error);
    return;
  }
  const { missing, extra } = found;
  if (missing === 0 && extra === 0) return;
  node.normalize(); // jetzt steht pdf-libs q davor und Q dahinter
  const contents = node.lookup(PDFName.of('Contents'));
  const repeated = (operator, times) => context.register(context.stream(`${operator}\n`.repeat(times)));
  if (extra > 0) contents.insert(0, repeated('q', extra));
  if (missing > 0) contents.push(repeated('Q', missing));
}
