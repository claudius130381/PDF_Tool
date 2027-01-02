// Schreibt state.formValues in die Felder des PDFs; auf Wunsch werden die
// Felder danach Teil des Seiteninhalts.
import {
  PDFName, PDFArray, PDFDict, PDFRef, PDFBool, PDFNull, PDFString, PDFHexString,
  PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList,
} from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { MSG } from '../messages.js';
import { isolateContent } from './isolate.js';
import { toWritable } from './pdfops.js';

const AP = PDFName.of('AP');
const N = PDFName.of('N');
const DA = PDFName.of('DA');
const HIDDEN = 2 | 32; // Anmerkungsflags Hidden und NoView
const MAX_AUTO_SIZE = 12; // pt, Grenze für „automatisch“, wie am Bildschirm
const FONT_SIZE = /([\d.]+)(\s+Tf)/;

const isChoice = (field) => field instanceof PDFDropdown || field instanceof PDFOptionList;
const isButton = (field) => field instanceof PDFCheckBox || field instanceof PDFRadioGroup;

// Streicht Einträge in /Fields und /Kids, hinter denen kein Objekt steht: an
// einem einzigen bräche pdf-lib beim ganzen Formular ab.
export function repairForm(doc) {
  const form = doc.catalog.lookup(PDFName.of('AcroForm'));
  const seen = new Set();
  const prune = (list) => {
    if (!(list instanceof PDFArray) || seen.has(list)) return;
    seen.add(list);
    for (let i = list.size() - 1; i >= 0; i -= 1) {
      const entry = list.lookup(i);
      if (entry instanceof PDFDict) prune(entry.lookup(PDFName.of('Kids')));
      else list.remove(i);
    }
  };
  if (form instanceof PDFDict) prune(form.lookup(PDFName.of('Fields')));
}

// Die Zustände „angekreuzt“ der Widgets eines Ankreuzfelds.
const onValues = (field) => field.acroField.getWidgets().map((widget) => widget.getOnValue());

// Heissen sie verschieden (Ja/Nein), ist das Feld eine Auswahl wie bei den
// Optionsfeldern: gespeichert wird der Name des gewählten Zustands.
export const isExclusive = (field) => field instanceof PDFCheckBox
  && new Set(onValues(field).filter(Boolean).map((on) => on.decodeText())).size > 1;

// pdf-lib kann hier nur den Zustand des ersten Widgets setzen, deshalb direkt.
function setExclusive(field, value) {
  const off = PDFName.of('Off');
  const states = onValues(field);
  const chosen = value === '' ? off : states.find((on) => on?.decodeText() === value);
  if (!chosen) return false;
  field.acroField.dict.set(PDFName.of('V'), chosen);
  field.acroField.getWidgets().forEach((widget, i) => widget.setAppearanceState(states[i] === chosen ? chosen : off));
  return true;
}

function clean(value, warn) {
  const { text, replaced } = toWritable(value);
  if (replaced) warn(MSG.CHAR_REPLACED);
  return text;
}

const sizeIn = (da) => Number(da?.decodeText().match(FONT_SIZE)?.[1] ?? 0);

// /DA des Felds, sonst eines Elternfelds, sonst des Formulars.
function inheritedDA(field) {
  for (let dict = field.acroField.dict; dict; dict = dict.lookup(PDFName.of('Parent'))) {
    const own = dict.lookup(DA);
    if (own) return own;
  }
  return field.doc.getForm().acroForm.dict.lookup(DA);
}

// Steht in der Datei schon ein Wert (/V, auch von einem Elternfeld)? Im Zweifel ja.
function hasStoredValue(field) {
  const isEmpty = (value) => value === undefined || value === PDFNull || value === PDFName.of('Off')
    || (value instanceof PDFArray && value.asArray().every((_, i) => isEmpty(value.lookup(i))))
    || ((value instanceof PDFString || value instanceof PDFHexString) && value.decodeText() === '');
  try {
    const V = PDFName.of('V');
    let { dict } = field.acroField;
    while (dict && !dict.has(V)) dict = dict.lookup(PDFName.of('Parent'));
    return !isEmpty(dict?.lookup(V));
  } catch (error) {
    console.warn(error);
    return true;
  }
}

// updateAppearances mit zwei Korrekturen: pdf-lib übersieht ein geerbtes /DA,
// und bei „automatisch“ (0 Tf) füllt es das ganze Feld (in grossen Feldern
// riesig) und trägt die Grösse fest ein. /DA bleibt deshalb, wie es war.
function draw(field, font) {
  const { dict } = field.acroField;
  const holders = [dict, ...field.acroField.getWidgets().map((widget) => widget.dict).filter((d) => d !== dict)];
  const before = holders.map((holder) => holder.get(DA));
  const inherited = inheritedDA(field);
  if (inherited && !dict.has(DA)) dict.set(DA, inherited);
  const auto = !holders.some((holder) => sizeIn(holder.lookup(DA)) > 0);
  field.updateAppearances(font);
  if (auto && holders.some((holder) => sizeIn(holder.lookup(DA)) > MAX_AUTO_SIZE)) {
    for (const holder of holders) {
      const da = holder.lookup(DA)?.decodeText();
      if (da) holder.set(DA, PDFString.of(da.replace(FONT_SIZE, `${MAX_AUTO_SIZE}$2`)));
    }
    field.updateAppearances(font);
  }
  // Ohne jedes /DA vorher bleibt das von pdf-lib ergänzte stehen.
  holders.forEach((holder, i) => {
    if (before[i]) holder.set(DA, before[i]);
    else if (inherited) holder.delete(DA);
  });
}

// Erscheinungsbild einer Auswahl: gezeigt werden die Bezeichnungen (pdf-lib
// nähme die gespeicherten Werte), und zwar nur mit Zeichen aus WinAnsi. Dafür
// stehen sie kurz in den Feldeinträgen, danach wieder die echten.
function drawChoice(field, font, warn) {
  const { dict } = field.acroField;
  const [opt, value] = [PDFName.of('Opt'), PDFName.of('V')];
  const before = [[opt, dict.get(opt)], [value, dict.get(value)]];
  const options = field.acroField.getOptions();
  const shown = new Map(options.map((option) => (
    [option.value.decodeText(), (option.display ?? option.value).decodeText()])));
  const list = field instanceof PDFOptionList;
  const chosen = field.acroField.getValues().map((v) => v.decodeText());
  const texts = chosen.map((v) => PDFHexString.fromText(clean(shown.get(v) ?? v, warn)));
  // Eine Liste zeigt alle Einträge, ein Klappfeld nur den gewählten.
  const labels = list ? [...shown.values()].map((text) => clean(text, warn)) : [];
  if (list) dict.set(opt, dict.context.obj(labels.map((text) => PDFHexString.fromText(text))));
  else dict.delete(opt);
  if (texts.length > 0) dict.set(value, dict.context.obj(texts));
  draw(field, font);
  for (const [key, old] of before) {
    if (old === undefined) dict.delete(key);
    else dict.set(key, old);
  }
}

function hasAppearance(field) {
  return field.acroField.getWidgets().every((widget) => widget.dict.lookup(AP) instanceof PDFDict
    && widget.dict.lookup(AP, PDFDict).has(N));
}

// Setzt einen Wert und liefert true; passt er nicht zum Feld, bleibt das Feld,
// wie es ist, und es liefert false.
async function setValue(field, value, getFont, warn) {
  if (field instanceof PDFTextField) {
    if (typeof value !== 'string') return false;
    let text = clean(value, warn);
    const max = field.getMaxLength();
    if (max !== undefined) text = text.slice(0, max);
    field.setText(text);
    draw(field, await getFont());
  } else if (isExclusive(field)) {
    return typeof value === 'string' && setExclusive(field, value);
  } else if (field instanceof PDFCheckBox) {
    if (typeof value !== 'boolean') return false;
    if (value) field.check();
    else field.uncheck();
    // Vorhandene Bilder bleiben: das Feld soll aussehen wie vorher.
    if (!hasAppearance(field)) field.updateAppearances();
  } else if (field instanceof PDFRadioGroup) {
    if (value === '') field.clear();
    else if (field.getOptions().includes(value)) field.select(value);
    else return false;
    if (!hasAppearance(field)) field.updateAppearances();
  } else if (isChoice(field)) {
    const known = field.acroField.getOptions().some((option) => option.value.decodeText() === value);
    if (value === '') field.clear();
    else if (known) {
      // acroField.setValues prüft gegen die Bezeichnungen, gespeichert wird
      // aber der Wert: direkt eintragen, /I (gewählte Stellen) ist dann alt.
      field.acroField.dict.set(PDFName.of('V'), PDFHexString.fromText(value));
      field.acroField.dict.delete(PDFName.of('I'));
    } else return false;
    drawChoice(field, await getFont(), warn);
  } else return false;
  return true;
}

// Zeichnet neu, was kein (oder laut Datei ein veraltetes) Erscheinungsbild hat.
async function refresh(field, stale, getFont, warn) {
  if (!stale && hasAppearance(field)) return;
  if (field instanceof PDFTextField) {
    let text;
    try {
      text = field.getText();
    } catch (error) {
      console.warn(error); // formatierter Text: das vorhandene Bild bleibt
      return;
    }
    if (text !== undefined) field.setText(clean(text, warn));
    draw(field, await getFont());
  } else if (isChoice(field)) {
    drawChoice(field, await getFont(), warn);
  } else if (isButton(field) && !hasAppearance(field)) {
    field.updateAppearances();
  }
}

// form.flatten() bricht ab, wenn einem Widget das Bild fehlt (Unterschrift,
// „Off“ beim Ankreuzfeld), und würde auch Verstecktes sichtbar machen.
function prepareFlatten(doc, field) {
  const { context } = doc;
  let blank = null;
  const empty = () => {
    blank ??= context.register(context.formXObject([], { BBox: context.obj([0, 0, 0, 0]) }));
    return blank;
  };
  for (const widget of field.acroField.getWidgets()) {
    const { dict } = widget;
    if (!(dict.lookup(AP) instanceof PDFDict)) dict.set(AP, context.obj({}));
    const ap = dict.lookup(AP, PDFDict);
    const normal = ap.lookup(N);
    const flags = dict.lookup(PDFName.of('F'))?.asNumber?.() ?? 0;
    if (flags & HIDDEN) {
      ap.set(N, empty());
    } else if (isButton(field) && normal instanceof PDFDict) {
      const value = field.acroField.getValue();
      const off = PDFName.of('Off');
      if (!(normal.get(value) instanceof PDFRef) && !(normal.get(off) instanceof PDFRef)) normal.set(off, empty());
    } else if (!(ap.get(N) instanceof PDFRef) || normal instanceof PDFDict) {
      const state = dict.get(PDFName.of('AS'));
      const ref = normal instanceof PDFDict && state ? normal.get(state) : undefined;
      ap.set(N, ref instanceof PDFRef ? ref : empty());
    }
  }
}

// Widgets, die auf keiner Seite liegen, sind nirgends zu sehen; form.flatten()
// bräche an ihnen ab. Liefert die Namen der Felder, die dabei ganz wegfallen.
function dropUnplaced(doc, form) {
  const placed = new Set(doc.getPages().flatMap((page) => {
    const annots = page.node.Annots();
    return annots ? annots.asArray().map((_, i) => annots.lookup(i)) : [];
  }));
  const removed = [];
  for (const field of form.getFields()) {
    try {
      const widgets = field.acroField.getWidgets();
      const lost = widgets.filter((widget) => !placed.has(widget.dict));
      if (lost.length === 0) continue;
      if (lost.length === widgets.length) {
        removed.push(field.getName());
        form.acroForm.removeField(field.acroField);
        continue;
      }
      const kids = field.acroField.Kids();
      for (let i = kids.size() - 1; i >= 0; i -= 1) {
        if (lost.some((widget) => widget.dict === kids.lookup(i))) kids.remove(i);
      }
    } catch (error) {
      console.warn(error);
    }
  }
  return removed;
}

// form.flatten() löscht Widgets, lässt ihre Verweise aber in /Annots stehen.
function dropMissingAnnots(doc) {
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = (annots?.size() ?? 0) - 1; i >= 0; i -= 1) {
      if (annots.lookup(i) === undefined) annots.remove(i);
    }
  }
}

// Die Feldnamen aller Widgets auf den Seiten, also aller, die man ausfüllen kann.
function shownNames(doc) {
  const names = new Set();
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i += 1) {
      const parts = [];
      const seen = new Set();
      for (let dict = annots.lookup(i); dict instanceof PDFDict && !seen.has(dict);
        dict = dict.lookup(PDFName.of('Parent'))) {
        seen.add(dict);
        const part = dict.lookup(PDFName.of('T'))?.decodeText?.();
        if (part !== undefined) parts.unshift(part);
      }
      if (parts.length > 0) names.add(parts.join('.'));
    }
  }
  return names;
}

// getFont() -> Promise der eingebetteten Helvetica. Ein Fehler am Formular
// verhindert nie das Speichern: was verloren ginge, wird gemeldet.
export async function writeForm(doc, state, { flatten, getFont, warn }) {
  // Ohne Formular nicht anfassen: getForm() legte sonst eines an.
  if (!doc.catalog.lookup(PDFName.of('AcroForm'))) return;
  const values = Object.entries(state.formValues);
  if (!flatten && values.length === 0) return;
  const lost = (name) => warn(`${MSG.FIELD_NOT_SAVED}„${name}“`);
  let form;
  const fields = new Map();
  try {
    repairForm(doc);
    form = doc.getForm();
    for (const field of form.getFields()) fields.set(field.getName(), field);
  } catch (error) {
    console.warn(error);
    warn(MSG.FORM_NOT_SAVED);
    return;
  }

  let shown = null;
  for (const [name, value] of values) {
    const field = fields.get(name);
    try {
      if (!field) {
        // Namen, die es gar nicht gibt, werden übergangen.
        shown ??= shownNames(doc);
        if (shown.has(name)) lost(name);
      } else if (!field.isReadOnly() && !await setValue(field, value, getFont, warn)) {
        lost(name);
      }
    } catch (error) {
      console.warn(error);
      lost(name);
    }
  }
  if (!flatten) return;

  try {
    for (const name of dropUnplaced(doc, form)) {
      fields.delete(name);
      if (Object.hasOwn(state.formValues, name)) lost(name);
    }
    const stale = form.acroForm.dict.lookup(PDFName.of('NeedAppearances')) === PDFBool.True;
    const changed = new Set(values.map(([name]) => name));
    for (const [name, field] of fields) {
      try {
        await refresh(field, stale && !changed.has(name), getFont, warn);
        prepareFlatten(doc, field);
      } catch (error) {
        console.warn(error);
        // Ohne Eingabe und ohne Wert in der Datei ging nichts verloren.
        if (Object.hasOwn(state.formValues, name) || hasStoredValue(field)) lost(name);
      }
    }
    for (const page of doc.getPages()) if (page.node.Annots()?.size() > 0) isolateContent(page);
    form.flatten({ updateFieldAppearances: false });
    dropMissingAnnots(doc);
  } catch (error) {
    console.warn(error);
    warn(MSG.NOT_FLATTENED);
  }
}
