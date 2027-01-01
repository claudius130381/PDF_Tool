// Schreibt state.formValues in die Felder des PDFs; auf Wunsch werden die
// Felder danach Teil des Seiteninhalts.
import {
  PDFName, PDFDict, PDFRef, PDFBool, PDFString, PDFHexString,
  PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList,
} from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { MSG } from '../messages.js';
import { toWinAnsi } from './pdfops.js';

const AP = PDFName.of('AP');
const N = PDFName.of('N');
const DA = PDFName.of('DA');
const HIDDEN = 2 | 32; // Anmerkungsflags Hidden und NoView
const MAX_AUTO_SIZE = 12; // pt, Grenze für „automatisch“, wie am Bildschirm
const FONT_SIZE = /([\d.]+)(\s+Tf)/;

const isChoice = (field) => field instanceof PDFDropdown || field instanceof PDFOptionList;
const isButton = (field) => field instanceof PDFCheckBox || field instanceof PDFRadioGroup;

function clean(value, warn) {
  const { text, replaced } = toWinAnsi(value);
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

// Setzt einen Wert; passt er nicht zum Feld, bleibt das Feld, wie es ist.
async function setValue(field, value, getFont, warn) {
  if (field instanceof PDFTextField) {
    if (typeof value !== 'string') return;
    let text = clean(value, warn);
    const max = field.getMaxLength();
    if (max !== undefined) text = text.slice(0, max);
    field.setText(text);
    draw(field, await getFont());
  } else if (field instanceof PDFCheckBox) {
    if (typeof value !== 'boolean') return;
    if (value) field.check();
    else field.uncheck();
    // Vorhandene Bilder bleiben: das Feld soll aussehen wie vorher.
    if (!hasAppearance(field)) field.updateAppearances();
  } else if (field instanceof PDFRadioGroup) {
    if (value === '') field.clear();
    else if (field.getOptions().includes(value)) field.select(value);
    else return;
    if (!hasAppearance(field)) field.updateAppearances();
  } else if (isChoice(field)) {
    const known = field.acroField.getOptions().some((option) => option.value.decodeText() === value);
    if (value === '') field.clear();
    else if (known) {
      // acroField.setValues prüft gegen die Bezeichnungen, gespeichert wird
      // aber der Wert: direkt eintragen, /I (gewählte Stellen) ist dann alt.
      field.acroField.dict.set(PDFName.of('V'), PDFHexString.fromText(value));
      field.acroField.dict.delete(PDFName.of('I'));
    } else return;
    drawChoice(field, await getFont(), warn);
  }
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

// getFont() -> Promise der eingebetteten Helvetica.
export async function writeForm(doc, state, { flatten, getFont, warn }) {
  // Ohne Formular nicht anfassen: getForm() legte sonst eines an.
  if (!doc.catalog.lookup(PDFName.of('AcroForm'))) return;
  const values = Object.entries(state.formValues);
  if (!flatten && values.length === 0) return;
  const form = doc.getForm();
  const fields = new Map(form.getFields().map((field) => [field.getName(), field]));
  for (const [name, value] of values) {
    const field = fields.get(name);
    if (field && !field.isReadOnly()) await setValue(field, value, getFont, warn);
  }
  if (!flatten) return;
  const stale = form.acroForm.dict.lookup(PDFName.of('NeedAppearances')) === PDFBool.True;
  const changed = new Set(values.map(([name]) => name));
  for (const [name, field] of fields) {
    await refresh(field, stale && !changed.has(name), getFont, warn);
    prepareFlatten(doc, field);
  }
  form.flatten({ updateFieldAppearances: false });
}
