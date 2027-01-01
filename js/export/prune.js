// Nach dem Löschen von Seiten: Behaltene Seiten dürfen nur noch auf das
// zeigen, was sie selbst brauchen. Verzeichnisse (/Resources) teilen sich oft
// alle Seiten; ohne dies bliebe zum Beispiel der Scan einer gelöschten Seite
// in der Datei.
import {
  decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFRawStream, PDFStream,
} from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { MSG } from '../messages.js';

const name = (text) => PDFName.of(text);
const CATEGORIES = ['XObject', 'Pattern', 'Font', 'ExtGState'];
// Alles, was wie ein Name aussieht. Zu viel Gefundenes schadet nicht, es
// bleibt dann nur ein Eintrag mehr stehen.
const NAMES = /\/([^\x00\t\n\f\r ()<>[\]{}/%]*)/g;

const dictOf = (value) => {
  if (value instanceof PDFStream) return value.dict;
  return value instanceof PDFDict ? value : null;
};
const dictAt = (dict, key) => dictOf(dict?.lookup(name(key)));

// Der entpackte Inhalt; wirft, wenn er sich nicht sicher lesen lässt.
function decoded(stream) {
  if (!(stream instanceof PDFRawStream)) return stream.getUnencodedContents();
  // pdf-lib beachtet /DecodeParms nicht: das Ergebnis wäre falsch.
  if (stream.dict.lookup(name('DecodeParms')) !== undefined) throw new Error('DecodeParms');
  return decodePDFRawStream(stream).decode();
}

function textOf(stream) {
  const bytes = decoded(stream);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return text;
}

function namesIn(streams) {
  const texts = streams.map(textOf);
  // Anzeigen fügen die Ströme einer Seite aneinander: auch ein darüber
  // verteilter Name zählt.
  if (texts.length > 1) texts.push(texts.join(''));
  return new Set(texts.flatMap((text) => [...text.matchAll(NAMES)].map(([, token]) => name(token))));
}

// Namen je Kategorie.
const noNames = () => Object.fromEntries(CATEGORIES.map((category) => [category, new Set()]));

// Was hinter einem Eintrag selbst wieder Namen verwendet: je Träger mit seinem
// Verzeichnis (oder ohne) und seinen Strömen.
function usersOf(category, value) {
  const dict = dictOf(value);
  if (!dict) return [];
  const user = (owner, streams) => ({ owner, resources: dictAt(owner, 'Resources'), streams });
  if (category === 'XObject' || category === 'Pattern') {
    const isImage = dict.lookup(name('Subtype')) === name('Image');
    return value instanceof PDFStream && !isImage ? [user(dict, [value])] : [];
  }
  if (category === 'Font') {
    const procs = dictAt(dict, 'CharProcs');
    if (!procs) return [];
    return [user(dict, procs.keys().map((key) => procs.lookup(key)).filter((proc) => proc instanceof PDFStream))];
  }
  const group = dictAt(dict, 'SMask')?.lookup(name('G'));
  return group instanceof PDFStream ? [user(group.dict, [group])] : [];
}

function contentsOf(node) {
  const contents = node.Contents();
  if (contents instanceof PDFArray) return contents.asArray().map((_, i) => contents.lookup(i));
  return contents ? [contents] : [];
}

function appearancesOf(node) {
  const annots = node.Annots();
  const found = [];
  for (let i = 0; i < (annots?.size() ?? 0); i += 1) {
    const appearance = dictAt(dictOf(annots.lookup(i)), 'AP');
    for (const key of appearance?.keys() ?? []) {
      const value = appearance.lookup(key);
      if (value instanceof PDFStream) found.push(value);
      else if (value instanceof PDFDict) {
        found.push(...value.keys().map((state) => value.lookup(state)).filter((v) => v instanceof PDFStream));
      }
    }
  }
  return found;
}

// Gibt jeder dieser Seiten (und allem, was sie zeichnet) ein eigenes
// Verzeichnis nur mit dem Verwendeten. warn(msg), wenn ein Inhalt nicht lesbar
// war: dort bleibt alles stehen.
export function pruneResources(doc, pages, warn) {
  const { context } = doc;
  const done = new Map(); // Träger -> was er beim Aufrufer nachschlägt; null: nicht lesbar
  let complete = true;

  // Bereinigt das Verzeichnis eines Trägers. Liefert die Namen, die er oder
  // seine Teile weiter oben nachschlagen könnten (je Kategorie), oder null.
  function visit(owner, resources, streams) {
    if (done.has(owner)) return done.get(owner);
    const borrowed = noNames();
    done.set(owner, borrowed);
    try {
      const needed = noNames();
      const queue = [];
      const need = (category, key) => {
        if (needed[category].has(key)) return;
        needed[category].add(key);
        queue.push([category, key]);
      };
      // Was hier fehlt, sucht die Anzeige womöglich weiter oben: pdf.js legt
      // etwa das Verzeichnis eines Füllmusters über das der Seite.
      for (const key of namesIn(streams)) {
        for (const category of CATEGORIES) {
          need(category, key);
          if (!dictAt(resources, category)?.has(key)) borrowed[category].add(key);
        }
      }
      const pass = (category, key) => {
        need(category, key);
        borrowed[category].add(key);
      };
      // Die Schleife durchläuft auch, was unterwegs dazukommt.
      for (const [category, key] of queue) {
        const value = dictAt(resources, category)?.lookup(key);
        for (const user of value ? usersOf(category, value) : []) {
          if (user.resources) {
            const more = visit(user.owner, user.resources, user.streams);
            if (!more) throw new Error('Teil nicht lesbar');
            for (const other of CATEGORIES) for (const missing of more[other]) pass(other, missing);
          } else {
            for (const used of namesIn(user.streams)) for (const other of CATEGORIES) pass(other, used);
          }
        }
      }
      if (!resources) return borrowed;
      const own = resources.clone(context);
      for (const category of CATEGORIES) {
        const entries = dictAt(resources, category);
        if (!entries) continue;
        const kept = entries.clone(context);
        for (const key of kept.keys()) if (!needed[category].has(key)) kept.delete(key);
        own.set(name(category), kept);
      }
      owner.set(name('Resources'), own);
    } catch (error) {
      console.warn(error);
      complete = false;
      done.set(owner, null);
      return null;
    }
    return borrowed;
  }

  for (const { node } of pages) {
    for (const stream of appearancesOf(node)) {
      const resources = dictAt(stream.dict, 'Resources');
      if (resources) visit(stream.dict, resources, [stream]);
    }
    visit(node, dictOf(node.Resources()), contentsOf(node));
  }
  // Das Standardverzeichnis des Formulars braucht nur Schriften; es ist oft
  // dasselbe wie das der Seiten.
  const form = dictAt(doc.catalog, 'AcroForm');
  const shared = dictAt(form, 'DR');
  if (shared) {
    const own = shared.clone(context);
    own.delete(name('XObject'));
    own.delete(name('Pattern'));
    form.set(name('DR'), own);
  }
  if (!complete) warn(MSG.CONTENT_MAY_REMAIN);
}
