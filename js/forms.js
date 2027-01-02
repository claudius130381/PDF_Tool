// Formularfelder des PDFs: mit pdf.js erkennen und als HTML-Eingaben über die
// Widgets legen. Die Werte stehen in state.formValues, je Feldname; was dort
// fehlt, kommt aus der Datei. Nur das Hauptdokument „d1“ hat Eingaben.
import { PDFDocument, PDFName, PDFRadioGroup } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { repairForm, isExclusive } from './export/forms.js';
import { todayString, timeString } from './tools/text.js';

const TOUCH = 44; // kleinste Tippfläche in CSS-Pixeln
const MIN_FONT_PX = 16; // darunter zoomt Safari beim Antippen in die Seite
const DEFAULT_SIZE = 12; // pt, wenn das Feld „automatisch“ vorgibt
// Mehrzeilige Felder in der Datei (pdf-lib): Zeilenabstand mal Schriftgrösse
// (1.2 mal die Höhe von Helvetica, 0.925), die erste Grundlinie eine Zeile unter
// dem Rand, der Rand 1 pt innerhalb des Rahmens.
const FILE_LINE = 1.2 * 0.925;
const FILE_INSET = 1; // pt
const MARGIN = 4; // px zum Seitenrand
const DATE_LENGTH = 10; // TT.MM.JJJJ
const FOCUS_WIDTH = 160; // px, so breit wird ein schmales Feld im Fokus höchstens
const KINDS = { Tx: 'text', Ch: 'choice', Sig: 'signature' };
const MIN_FRAME = 36; // pt, kleiner ist eine Schaltfläche kein Fotorahmen
const PHOTO_NAME = /photo|foto|bild|image|picture/i;

// --- Lesen ---

const load = (bytes) => PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });

// Was pdf.js nicht richtig liefert, liest pdf-lib:
// radios: pdf.js kennt nur den Zustand im Widget, pdf-lib wählt aber nach dem
//   Namen der Option (/Opt). Je Feld: Zustand -> Option.
// exclusive: Ankreuzfelder mit verschieden heissenden Widgets (Ja/Nein).
//   Je Feld: Widget-Id wie bei pdf.js -> Name seines Zustands.
// tooltips: /TU steht oft nur beim Elternfeld, pdf.js liest nur das Widget.
// doc: das Dokument in pdf-lib. Es darf danach nicht gespeichert werden.
function readStates(doc) {
  const radios = new Map();
  const exclusive = new Map();
  const tooltips = new Map();
  const read = (field) => {
    const name = field.getName();
    for (let dict = field.acroField.dict; dict; dict = dict.lookup(PDFName.of('Parent'))) {
      const text = dict.lookup(PDFName.of('TU'))?.decodeText?.();
      if (!text) continue;
      tooltips.set(name, text);
      break;
    }
    if (field instanceof PDFRadioGroup) {
      const exported = field.acroField.getExportValues();
      radios.set(name, new Map(field.acroField.getOnValues().map((on, i) => (
        [on.decodeText(), exported?.[i]?.decodeText() ?? on.decodeText()]))));
    } else if (isExclusive(field)) {
      exclusive.set(name, new Map(field.acroField.getWidgets().map((widget) => {
        const ref = doc.context.getObjectRef(widget.dict);
        const id = ref && `${ref.objectNumber}R${ref.generationNumber || ''}`;
        return [id, widget.getOnValue()?.decodeText()];
      })));
    }
  };
  // Was nicht lesbar ist, für das gelten die Angaben von pdf.js.
  const attempt = (work) => {
    try {
      work();
    } catch (error) {
      console.warn(error);
    }
  };
  attempt(() => {
    repairForm(doc);
    for (const field of doc.getForm().getFields()) attempt(() => read(field));
  });
  return { radios, exclusive, tooltips };
}

const first = (value) => (Array.isArray(value) ? value[0] : value) ?? '';

// Skripte führt die App nicht aus. Die üblichen Formatangaben von Acrobat liest
// sie aber und handelt selbst danach:
//   { type: 'time' } | { type: 'date', pattern } | { type: 'number', decimals, comma, unit, prepend }
// comma: Dezimalkomma statt Punkt; unit: angehängt (oder vorangestellt), samt Abstand.
const scriptOf = (data, ...keys) => keys.flatMap((key) => data.actions?.[key] ?? []).join(' ');

function formatOf(data) {
  const script = scriptOf(data, 'Format', 'Keystroke');
  if (/AFTime_(Format|Keystroke)(Ex)?\s*\(/.test(script)) return { type: 'time' };
  const date = /AFDate_(?:Format|Keystroke)(?:Ex)?\s*\(\s*(?:"([^"]*)")?/.exec(script);
  // Ohne Muster (AFDate_Format mit Nummer) gilt die Schreibweise als unbekannt.
  if (date) return { type: 'date', pattern: (date[1] ?? '').toLowerCase() };
  const number = /AFNumber_(?:Format|Keystroke)\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*\d+\s*,\s*\d+\s*,\s*("(?:[^"\\]|\\.)*")\s*,\s*(true|false)/.exec(script);
  if (!number) return null;
  let unit = '';
  try {
    unit = JSON.parse(number[3]);
  } catch {
    // ohne Einheit
  }
  return { type: 'number', decimals: Math.min(Number(number[1]), 10), comma: Number(number[2]) >= 2, unit, prepend: number[4] === 'true' };
}

// Nur in dieser Schreibweise lässt sich die Datumsauswahl des Geräts nutzen.
const DAY_PATTERN = 'dd.mm.yyyy';
const DAY = /^(\d\d)\.(\d\d)\.(\d{4})$/;
const toIso = (text) => text.replace(DAY, '$3-$2-$1');
const fromIso = (text) => text.replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$3.$2.$1');

// Ohne Formatangabe hilft der Hinweistext des Felds.
// Zahl: «Zahl · Einheit V · Stellen 2» oder «Number · unit V · decimals 2».
export function formatFromTooltip(text) {
  const unit = /(?:Einheit|unit)\s+([^\s·,;]+)/i.exec(text);
  if (unit && /Zahl|number/i.test(text)) {
    const decimals = /(?:Stellen|decimals)\s+(\d+)/i.exec(text);
    return { type: 'number', decimals: Math.min(Number(decimals?.[1] ?? 0), 10), comma: false, unit: ` ${unit[1]}`, prepend: false };
  }
  if (/hh:mm/i.test(text)) return { type: 'time' };
  if (/(tt|dd)\.mm\.(jjjj|yyyy)/i.test(text)) return { type: 'date', pattern: DAY_PATTERN };
  return null;
}

// Zahl mit den verlangten Stellen und der Einheit; was keine Zahl ist, bleibt stehen.
export function formatNumber(text, { decimals, comma, unit, prepend }) {
  const bare = unit.trim() ? text.split(unit.trim()).join('') : text;
  const raw = bare.replace(/[\s'’]/g, '').replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(raw)) return text;
  const fixed = Number(raw).toFixed(decimals);
  const body = comma ? fixed.replace('.', ',') : fixed;
  return prepend ? `${unit}${body}` : `${body}${unit}`;
}

// Der Zeitstempel, den das Ausfüllen von field auslöst: { name, value } für das
// Feld field.stamp, solange es leer ist; sonst null. fields: wie readFields.
export function stampFor(field, fields, formValues, now = new Date()) {
  const target = field.stamp && fields.find((one) => one.name === field.stamp && one.kind === 'text' && !one.readOnly);
  if (!target) return null;
  const current = Object.hasOwn(formValues, target.name) ? formValues[target.name] : target.value;
  if (current !== '') return null;
  const value = target.format?.type === 'time' ? timeString(now) : `${todayString(now)} ${timeString(now)}`;
  return { name: target.name, value };
}

// Fotorahmen: eine Schaltfläche, über die Acrobat ein Bild lädt.
function isPhotoFrame(data) {
  if (!data.pushButton) return false;
  const [x0, y0, x1, y1] = data.rect;
  if (Math.abs(x1 - x0) < MIN_FRAME || Math.abs(y1 - y0) < MIN_FRAME) return false;
  const script = Object.values(data.actions ?? {}).flat().join(' ');
  return script.includes('buttonImportIcon') || PHOTO_NAME.test(`${data.fieldName} ${data.alternativeText ?? ''}`);
}

function describe(data, pageIndex) {
  const photo = isPhotoFrame(data);
  const kind = photo ? 'photo' : data.checkBox ? 'checkbox' : data.radioButton ? 'radio' : KINDS[data.fieldType];
  const field = {
    name: data.fieldName,
    kind,
    pageIndex,
    rect: [...data.rect],
    value: '',
    readOnly: !photo && Boolean(data.readOnly),
    multiline: Boolean(data.multiLine),
    // Zeichnet pdf.js den Inhalt selbst auf die Seite? Siehe viewer.js.
    painted: Boolean(data.hasOwnCanvas),
    rotation: data.rotation ?? 0,
    fontSize: data.defaultAppearanceData?.fontSize ?? 0,
    borderWidth: data.borderStyle?.width ?? 0, // pt
    tooltip: data.alternativeText ?? '', // /TU
  };
  // Feldnamen, die das Skript des Felds nennt: dort trägt Acrobat die Zeit ein.
  if (kind === 'text' || photo) {
    field.named = [...scriptOf(data, 'Validate', 'Action').matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  }
  if (kind === 'text') field.format = formatOf(data);
  if (kind === 'text') {
    field.value = String(first(data.fieldValue)).replace(/\r\n?/g, '\n');
    field.maxLength = data.maxLen ?? 0;
  } else if (kind === 'checkbox') {
    field.exportValue = data.exportValue;
    field.value = data.fieldValue === data.exportValue;
  } else if (kind === 'choice') {
    field.options = data.options.map((option) => option.exportValue);
    field.labels = data.options.map((option) => option.displayValue);
    field.value = first(data.fieldValue);
  }
  return field;
}

// Ein Eintrag je Widget: { name, kind, pageIndex, rect, value, readOnly,
// (kind 'photo': ein Fotorahmen, ohne Wert). Textfelder tragen format (siehe
// formatOf, sonst null); Text- und Fotofelder stamp: Name des Felds, das beim
// Ausfüllen die Zeit bekommt, oder ''.
// multiline, options?, exportValue? } sowie painted, rotation, fontSize, tooltip
// und je nach Art maxLength, labels oder exclusive (Ankreuzfeld, dessen value
// der exportValue des angekreuzten Widgets oder '' ist). pdf ist das Dokument aus
// pdf.js, source dasselbe in pdf-lib, falls es schon gelesen ist (openPdf).
export async function readFields(pdf, source = null) {
  const known = await pdf.getFieldObjects(); // null ohne Formular
  if (!known) return [];
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, async (_, pageIndex) => {
    const page = await pdf.getPage(pageIndex + 1);
    const annotations = await page.getAnnotations({ intent: 'display' });
    return annotations
      .filter((data) => data.subtype === 'Widget' && !data.hidden && (!data.pushButton || isPhotoFrame(data)))
      .map((data) => ({ data, field: describe(data, pageIndex) }))
      .filter(({ field }) => field.kind);
  }));
  const widgets = pages.flat();
  const states = widgets.length > 0 ? readStates(source ?? await load(await pdf.getData())) : null;
  const checked = new Map(); // Ja/Nein-Feld -> angekreuzter Zustand
  for (const { data, field } of widgets) {
    field.tooltip ||= states.tooltips.get(field.name) ?? '';
    const ids = field.kind === 'checkbox' && states.exclusive.get(field.name);
    if (!ids) continue;
    field.exclusive = true;
    field.exportValue = ids.get(data.id) ?? data.exportValue;
    if (field.value) checked.set(field.name, field.exportValue);
  }
  const names = new Set(widgets.map(({ field }) => field.name));
  return widgets.map(({ data, field }) => {
    if (field.kind === 'text') field.format ??= formatFromTooltip(field.tooltip);
    if (field.named) {
      const own = `${field.name}_zeit`;
      field.stamp = field.named.find((name) => name !== field.name && names.has(name)) ?? (names.has(own) ? own : '');
      delete field.named;
    }
    if (field.exclusive) field.value = checked.get(field.name) ?? '';
    // Ein Widget ohne Eintrag im Formular liesse sich nicht speichern.
    // Unterschrift und Foto liegen als Bild auf der Seite, nicht im Feld.
    if (!Object.hasOwn(known, field.name) && field.kind !== 'photo' && field.kind !== 'signature') field.readOnly = true;
    if (field.kind === 'radio') {
      const option = (state) => states.radios.get(field.name)?.get(state) ?? state;
      field.exportValue = option(data.buttonValue);
      field.value = data.fieldValue && data.fieldValue !== 'Off' ? option(data.fieldValue) : '';
    }
    return field;
  });
}

// --- Anzeigen ---

let sessions = 0; // je Fokus ein eigener Rückgängig-Schritt

// Eines von mehreren: Optionsfeld oder Ja/Nein-Ankreuzfeld.
const isPick = (field) => field.kind === 'radio' || Boolean(field.exclusive);
const isPicked = (field, value) => value !== '' && value === field.exportValue;
const title = (field) => field.tooltip || field.name;
const isButton = (field) => field.kind === 'checkbox' || field.kind === 'radio';
const isTyped = (field) => field.kind === 'text' || field.kind === 'choice';
const px = (value) => `${value}px`;

function setBox(el, { left, top, width, height }) {
  Object.assign(el.style, { left: px(left), top: px(top), width: px(width), height: px(height) });
}

// Tippflächen von mindestens TOUCH; wo sich zwei überschneiden würden, liegt die
// Grenze in der Mitte zwischen den Kästchen.
function hitAreas(rects) {
  const areas = rects.map(({ left, top, width, height }) => {
    const [w, h] = [Math.max(TOUCH, width), Math.max(TOUCH, height)];
    const [x, y] = [left + width / 2, top + height / 2];
    return { x, y, left: x - w / 2, top: y - h / 2, right: x + w / 2, bottom: y + h / 2 };
  });
  areas.forEach((one, i) => {
    for (const two of areas.slice(i + 1)) {
      if (one.right <= two.left || two.right <= one.left || one.bottom <= two.top || two.bottom <= one.top) continue;
      const across = Math.abs(one.x - two.x) >= Math.abs(one.y - two.y);
      const [at, low, high] = across ? ['x', 'left', 'right'] : ['y', 'top', 'bottom'];
      if (one[at] === two[at]) continue; // Widgets genau aufeinander
      const [before, after] = one[at] < two[at] ? [one, two] : [two, one];
      const middle = (one[at] + two[at]) / 2;
      before[high] = Math.min(before[high], middle);
      after[low] = Math.max(after[low], middle);
    }
  });
  return areas.map(({ left, top, right, bottom }) => ({ left, top, width: right - left, height: bottom - top }));
}

const baselines = new Map(); // Schrift und Grösse -> erste Grundlinie unter der Oberkante, in px

// Wo der Browser in dieser Schrift und Grösse (px) die erste Zeile hinsetzt, bei
// FILE_LINE und ohne Innenabstand. Gemessen, weil es von der Schrift des Geräts
// abhängt und der Browser je Grösse anders rundet.
function firstBaseline(el, font) {
  const doc = el.ownerDocument;
  const family = doc.defaultView.getComputedStyle(el).fontFamily || 'Helvetica, Arial, sans-serif';
  const key = `${family}|${font.toFixed(2)}`;
  if (!baselines.has(key)) {
    const probe = doc.createElement('div');
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;line-height:${FILE_LINE}`;
    probe.style.fontFamily = family;
    probe.style.fontSize = px(font);
    const mark = doc.createElement('span');
    mark.style.cssText = 'display:inline-block;width:1px;height:0';
    probe.append(mark, 'x');
    doc.body.append(probe);
    if (baselines.size > 200) baselines.clear(); // jede Zoomstufe bringt eine Grösse
    baselines.set(key, mark.getBoundingClientRect().bottom - probe.getBoundingClientRect().top);
    probe.remove();
  }
  return baselines.get(key);
}

// Lage eines Eingabefelds. Kleine Schrift wird nicht kleiner gesetzt, sondern
// das Feld mit 16 px per transform verkleinert: so zoomt Safari nie. Im Fokus
// fällt die Verkleinerung weg.
function placeInput(el, field, transform, focused) {
  const area = transform.rectToScreen(field.rect);
  const angle = (((transform.rotation - field.rotation) % 360) + 360) % 360;
  const [width, height] = angle % 180 ? [area.height, area.width] : [area.width, area.height];
  const points = height / transform.scale;
  let size = field.fontSize || (field.multiline ? DEFAULT_SIZE : Math.min(DEFAULT_SIZE, points * 0.65));
  if (!field.multiline) size = Math.min(size, points * 0.8);
  const natural = size * transform.scale;
  const font = Math.max(MIN_FONT_PX, natural);
  const shrink = natural / font;
  let w = width / shrink;
  let h = height / shrink;
  if (focused) {
    // Eine Zeile lässt sich im Feld schieben: kaum verbreitern, sonst bliebe
    // daneben kein Platz für „Heute“. Mehrzeilige behalten ihren Umbruch.
    const widest = field.multiline ? w : Math.min(w, FOCUS_WIDTH);
    w = Math.max(width, Math.min(widest, transform.width - 2 * MARGIN));
    h = Math.max(height, Math.min(Math.max(h, 1.4 * font), transform.height - 2 * MARGIN));
  }
  let left = area.left + (area.width - w) / 2;
  let top = area.top + (area.height - h) / 2;
  if (focused && angle === 0) {
    const keep = (value, extent, page) => Math.max(0, Math.min(value, page - extent));
    // Wächst nach rechts und unten, solange dort Platz ist.
    left = keep(area.left, w, transform.width);
    top = keep(area.top - (h - height) / 2, h, transform.height);
  }
  setBox(el, { left, top, width: w, height: h });
  el.style.fontSize = px(font);
  if (field.multiline) {
    // Die Zeilen stehen, wo sie die gespeicherte Datei hinsetzt.
    const inset = (field.borderWidth + FILE_INSET) * transform.scale / (focused ? 1 : shrink);
    el.style.lineHeight = FILE_LINE;
    el.style.padding = `${px(Math.max(0, inset + font * FILE_LINE - firstBaseline(el, font)))} ${px(inset)} 0`;
  }
  el.style.transform = [angle && `rotate(${angle}deg)`, !focused && shrink < 1 && `scale(${shrink})`]
    .filter(Boolean).join(' ');
  return { left, top, width: w, height: h };
}

// Legt die Eingaben für die Widgets einer Seite in deren div.formLayer und hält
// sie mit dem Speicher gleich. fieldsOfPage: Einträge von readFields,
// transform: wie viewer.transformFor. Liefert { update(transform), destroy() };
// update nach Zoom oder Drehung verschiebt nur, der Fokus bleibt.
// allFields: die Felder aller Seiten, für Zeitstempel.
export function mountFormLayer(pageEl, fieldsOfPage, transform, store, { onSignatureField, onPhotoField, allFields = fieldsOfPage } = {}) {
  const layer = pageEl.querySelector('.formLayer');
  const doc = layer.ownerDocument;
  let current = transform;
  let active = null; // { entry, button }: das Textfeld im Fokus

  const valueOf = (field) => {
    const { formValues } = store.get();
    return !field.readOnly && Object.hasOwn(formValues, field.name) ? formValues[field.name] : field.value;
  };
  const dispatch = (field, value, coalesceKey) => {
    store.dispatch({ type: 'setFormValue', name: field.name, value, coalesceKey });
  };

  function create(tag, className, field, parent = layer) {
    const el = doc.createElement(tag);
    el.className = className;
    if (field) el.dataset.field = field.name;
    parent.append(el);
    return el;
  }

  function label(field) {
    const at = field.options.indexOf(valueOf(field));
    return at < 0 ? String(valueOf(field)) : field.labels[at];
  }

  function readOnly(field) {
    const el = create('div', `form-static form-${field.kind}`, field);
    if (!field.painted) {
      if (isPick(field)) el.textContent = isPicked(field, field.value) ? (field.kind === 'radio' ? '●' : '✓') : '';
      else if (field.kind === 'checkbox') el.textContent = field.value ? '✓' : '';
      else if (field.kind === 'choice') el.textContent = label(field);
      else el.textContent = String(field.value);
    }
    return { field, el };
  }

  function signature(field) {
    const el = create('button', 'form-signature', field);
    el.type = 'button';
    el.setAttribute('aria-label', `Unterschriftsfeld ${title(field)}`);
    el.addEventListener('click', () => onSignatureField?.(field));
    return { field, el };
  }

  function photo(field) {
    const el = create('button', 'form-photo', field);
    el.type = 'button';
    el.setAttribute('aria-label', `Foto einfügen: ${title(field)}`);
    el.addEventListener('click', () => onPhotoField?.(field));
    return { field, el };
  }

  function toggle(field) {
    const hit = create('label', 'form-hit', null);
    const el = create('input', `form-${field.kind}`, field, hit);
    el.type = field.kind;
    el.setAttribute('aria-label', isPick(field) ? `${title(field)}: ${field.exportValue}` : title(field));
    el.addEventListener('change', () => {
      if (!isPick(field)) dispatch(field, el.checked);
      else dispatch(field, el.checked ? field.exportValue : '');
    });
    return { field, el, hit };
  }

  function dropToday() {
    active?.button?.remove();
    active = null;
  }

  function placeToday() {
    const { entry, button } = active;
    const box = placeInput(entry.el, entry.field, current, true);
    const [w, h] = [button.offsetWidth, button.offsetHeight];
    const right = box.left + box.width + MARGIN;
    const below = box.top + box.height + MARGIN;
    const beside = right + w <= current.width;
    button.style.left = px(beside ? right : Math.max(0, Math.min(box.left, current.width - w)));
    // Sonst lieber darüber: das Feld darunter kommt meist als nächstes.
    const above = box.top - h - MARGIN;
    button.style.top = px(beside ? box.top + (box.height - h) / 2 : above >= 0 ? above : below);
  }

  function today(entry) {
    const button = create('button', 'form-today', null);
    button.type = 'button';
    const time = entry.field.format?.type === 'time';
    button.textContent = time ? 'Jetzt' : 'Heute';
    button.setAttribute('aria-label', time ? 'Jetzige Uhrzeit einfügen' : 'Heutiges Datum einfügen');
    // Der Fokus bleibt im Feld.
    for (const type of ['pointerdown', 'mousedown']) button.addEventListener(type, (event) => event.preventDefault());
    button.addEventListener('click', () => {
      const { el } = entry;
      if (time) el.value = timeString();
      else if (el.type === 'date') el.value = toIso(todayString());
      else el.setRangeText(todayString(), el.selectionStart, el.selectionEnd, 'end');
      if (el.type === 'text' && entry.field.maxLength > 0) el.value = el.value.slice(0, entry.field.maxLength);
      el.dispatchEvent(new doc.defaultView.Event('input'));
    });
    // Mit der Tabulatortaste vom Knopf weiter.
    button.addEventListener('blur', (event) => {
      if (event.relatedTarget === entry.el || active?.button !== button) return;
      dropToday();
      placeInput(entry.el, entry.field, current, false);
    });
    return button;
  }

  function typed(field) {
    const tag = field.kind === 'choice' ? 'select' : field.multiline ? 'textarea' : 'input';
    const el = create(tag, `form-${field.kind}`, field);
    el.setAttribute('aria-label', title(field));
    // Was das Feld zeigt und was gespeichert wird, unterscheidet sich nur bei der Datumsauswahl.
    const entry = {
      field,
      el,
      read: () => (el.type === 'date' ? fromIso(el.value) : el.value),
      show: (value) => (el.type === 'date' ? toIso(value) : value),
    };
    if (tag === 'select') {
      // Der leere Eintrag, wenn die Liste nicht schon einen hat.
      const blank = field.options.includes('') ? [] : [['', '']];
      const options = [...blank, ...field.options.map((value, i) => [value, field.labels[i]])];
      // Ein Wert aus der Datei, der nicht zur Liste gehört, bleibt sichtbar.
      if (field.value && !field.options.includes(field.value)) options.push([field.value, field.value]);
      for (const [value, text] of options) el.add(new doc.defaultView.Option(text, value));
    } else {
      if (tag === 'input') {
        const kind = field.format?.type;
        // Die Uhrzeitauswahl des Geräts; ein Wert aus der Datei in anderer Form bliebe darin leer.
        el.type = kind === 'time' && /^(\d\d:\d\d)?$/.test(field.value) ? 'time' : 'text';
        // Ebenso die Datumsauswahl; sie rechnet mit JJJJ-MM-TT, gespeichert wird TT.MM.JJJJ.
        if (kind === 'date' && field.format.pattern === DAY_PATTERN && (field.value === '' || DAY.test(field.value))) el.type = 'date';
        if (kind === 'number') {
          el.inputMode = 'decimal';
          el.placeholder = field.format.unit.trim(); // die Einheit ist schon im leeren Feld zu sehen
        }
        if (kind === 'time') el.inputMode = 'numeric';
      }
      el.autocomplete = 'off';
      if (field.maxLength > 0) el.maxLength = field.maxLength;
    }

    let key = null;
    el.addEventListener('focus', () => {
      sessions += 1;
      key = `form:${field.name}:${sessions}`;
      if (active?.entry === entry) return;
      dropToday();
      const kind = field.format?.type;
      if (kind === 'number') el.select(); // die neue Zahl ersetzt die alte samt Einheit
      // In ein zu kurzes Feld passte das Datum nur abgeschnitten.
      const fits = kind === 'time' || !(field.maxLength > 0 && field.maxLength < DATE_LENGTH);
      if (field.kind === 'text' && kind !== 'number' && fits) {
        active = { entry, button: today(entry) };
        placeToday();
      } else {
        placeInput(el, field, current, true);
      }
    });
    // Stellen und Einheit ergänzen, sobald die Zahl fertig getippt ist.
    const finishNumber = () => {
      if (field.format?.type !== 'number') return;
      const formatted = formatNumber(el.value, field.format);
      if (formatted === el.value) return;
      el.value = formatted;
      dispatch(field, formatted, key);
    };
    el.addEventListener('change', finishNumber); // «Fertig» auf der Tastatur, auch ohne Verlassen
    el.addEventListener('blur', (event) => {
      if (active?.button && event.relatedTarget === active.button) return;
      finishNumber();
      if (field.kind === 'text' && el.value !== '') {
        const stamp = stampFor(field, allFields, store.get().formValues);
        if (stamp) store.dispatch({ type: 'setFormValue', ...stamp, coalesceKey: key });
      }
      dropToday();
      placeInput(el, field, current, false);
      el.scrollTop = 0; // unverändert zu sehen ist der Anfang
      el.scrollLeft = 0;
    });
    el.addEventListener(tag === 'select' ? 'change' : 'input', () => dispatch(field, entry.read(), key));
    // Das vergrösserte Feld liegt über seinen Nachbarn: ein Tipp auf deren Platz gilt ihnen.
    if (tag === 'input') {
      el.addEventListener('click', (event) => {
        if (doc.activeElement !== el) return;
        const box = layer.getBoundingClientRect();
        const [x, y] = [event.clientX - box.left, event.clientY - box.top];
        const holds = (other) => {
          const { left, top, width, height } = current.rectToScreen(other.rect);
          return x >= left && x <= left + width && y >= top && y <= top + height;
        };
        if (holds(field)) return;
        const other = entries.find((one) => one !== entry && !one.field.readOnly && holds(one.field));
        if (!other) return;
        if (isTyped(other.field)) other.el.focus();
        else other.el.click();
      });
    }
    el.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' && !(event.key === 'Enter' && tag === 'input' && !event.isComposing)) return;
      event.stopPropagation();
      el.blur();
    });
    return entry;
  }

  const entries = fieldsOfPage.map((field) => {
    if (field.kind === 'photo') return photo(field);
    if (field.readOnly) return readOnly(field);
    if (field.kind === 'signature') return signature(field);
    return isButton(field) ? toggle(field) : typed(field);
  });

  function sync() {
    for (const entry of entries) {
      const { field, el } = entry;
      if (field.readOnly || (!isTyped(field) && !isButton(field))) continue;
      const value = valueOf(field);
      if (isPick(field)) el.checked = isPicked(field, value);
      else if (field.kind === 'checkbox') el.checked = Boolean(value);
      else {
        const shown = entry.show?.(String(value)) ?? String(value);
        if (el.value !== shown) el.value = shown; // sonst spränge die Schreibmarke
      }
    }
  }

  function update(next) {
    current = next;
    const toggles = entries.filter(({ hit }) => hit);
    const rects = toggles.map(({ field }) => current.rectToScreen(field.rect));
    hitAreas(rects).forEach((area, i) => {
      const { el, hit } = toggles[i];
      const rect = rects[i];
      setBox(hit, area);
      setBox(el, { ...rect, left: rect.left - area.left, top: rect.top - area.top });
      el.style.fontSize = px(Math.min(rect.width, rect.height) * 0.85);
    });
    for (const entry of entries) {
      const { field, el, hit } = entry;
      if (hit) continue;
      const rect = current.rectToScreen(field.rect);
      if (field.kind === 'photo') {
        setBox(el, rect);
      } else if (field.readOnly) {
        setBox(el, rect);
        el.style.fontSize = px(Math.min(DEFAULT_SIZE * current.scale, rect.height * 0.75));
      } else if (field.kind === 'signature') {
        const [width, height] = [Math.max(TOUCH, rect.width), Math.max(TOUCH, rect.height)];
        setBox(el, { left: rect.left - (width - rect.width) / 2, top: rect.top - (height - rect.height) / 2, width, height });
      } else if (active?.entry !== entry) {
        placeInput(el, field, current, doc.activeElement === el);
      }
    }
    if (active) placeToday();
  }

  const unsubscribe = store.subscribe(sync);
  sync();
  update(transform);

  return {
    update,
    destroy() {
      unsubscribe();
      dropToday();
      layer.replaceChildren();
    },
  };
}

// Die Eingaben für alle Seiten von „d1“; folgt Zoom und Änderungen der Seiten.
export function createForms({ viewer, store, fields, onSignatureField, onPhotoField }) {
  const byPage = new Map(); // pageIndex -> Felder
  for (const field of fields) {
    if (!byPage.has(field.pageIndex)) byPage.set(field.pageIndex, []);
    byPage.get(field.pageIndex).push(field);
  }
  const mounted = new Map(); // pageId -> { element, layer }
  let pages = null;

  function place() {
    pages = store.get().pages;
    for (const [pageId, { element, layer }] of mounted) {
      if (viewer.pageElement(pageId) === element) continue;
      layer.destroy();
      mounted.delete(pageId);
    }
    for (const page of pages) {
      const ofPage = page.docId === 'd1' && byPage.get(page.srcIndex);
      if (!ofPage) continue;
      const transform = viewer.transformFor(page.id);
      const known = mounted.get(page.id);
      if (known) {
        known.layer.update(transform);
        continue;
      }
      const element = viewer.pageElement(page.id);
      mounted.set(page.id, { element, layer: mountFormLayer(element, ofPage, transform, store, { onSignatureField, onPhotoField, allFields: fields }) });
    }
  }

  const stop = [
    store.subscribe((state) => { if (state.pages !== pages) place(); }),
    viewer.onScaleChange(place),
  ];
  place();

  return {
    destroy() {
      for (const unsubscribe of stop) unsubscribe();
      for (const { layer } of mounted.values()) layer.destroy();
      mounted.clear();
    },
  };
}
