# PDF-Werkzeug Stufe 1 – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eine Web-App, mit der man auf Mac, iPhone und iPad PDFs ausfüllt, unterschreibt, kommentiert, mit Fotos ergänzt und deren Seiten ordnet – alles auf dem Gerät.

**Architecture:** pdf.js zeigt an, pdf-lib schreibt. Dazwischen liegt ein reines Datenmodell (`state`) mit allen Elementen des Benutzers in PDF-Koordinaten; eine SVG-Ebene zeichnet es am Bildschirm, `exportPdf` schreibt es ins PDF. Jeder Export beginnt frisch bei den Original-Bytes, das Original wird nie verändert.

**Tech Stack:** HTML, CSS, JavaScript als ES-Module, kein Framework, kein Build-Schritt. pdf.js `pdfjs-dist@4.10.38` (legacy build), pdf-lib `1.17.1`, beide als Dateien unter `vendor/`. Tests laufen im Browser über eine eigene kleine Testseite. Lokaler Server: `python3 -m http.server 8000`.

**Spec:** `docs/superpowers/specs/2027-01-01-pdf-werkzeug-design.md` – vor jedem Task lesen; dieser Plan wiederholt das Design nicht.

## Global Constraints

- Kein PDF, kein Foto, keine Unterschrift verlässt das Gerät. Keine Netzwerkaufrufe ausser dem Laden der eigenen Programmdateien. Keine Analyse-Dienste, keine CDN-Verweise zur Laufzeit.
- Kein Node.js, kein Xcode, kein Build-Schritt. Nur Dateien, die ein statischer Server ausliefert.
- Zielbrowser: aktuelles Safari (iPhone, iPad, Mac) und aktuelles Chrome (Mac).
- Oberfläche auf Deutsch, Schweizer Schreibweise (ss statt ß). Code-Bezeichner auf Englisch.
- Gespeichert wird immer als neue Datei `<Name>-bearbeitet.pdf`.
- Gespeicherte Markierungen sind Standard-PDF-Anmerkungen **mit** Appearance Stream (`/AP /N`), damit Vorschau, Adobe Reader und PDFgear dasselbe zeigen.
- Unterschriften und Fotos werden immer in den Seiteninhalt gezeichnet, nie als Anmerkung.
- Datumsformat `TT.MM.JJJJ`.
- iPhone: Werkzeugleiste unten, Tippflächen mindestens 44×44 CSS-Pixel.
- Alle Koordinaten im Modell sind PDF-Punkte im Benutzerraum der Quellseite (Ursprung und Achsen wie in der Datei, ohne Seitendrehung).
- Das Herunterladen der beiden Bibliotheken (Task 1) und jedes `git push` brauchen die ausdrückliche Zustimmung des Auftraggebers im Chat.

## Review Focus

1. Text mit Zeichen ausserhalb von WinAnsi (Emoji, „✓“, kyrillisch) in freiem Text, Formularfeld oder Bildunterschrift: Speichern darf nicht abbrechen; das Zeichen wird zu `?`, und die App sagt das einmal. → Tests in Task 7 und 8.
2. Geöffnete Datei ist kein PDF, leer oder beschädigt: verständliche Meldung, die App bleibt bedienbar. → Test in Task 4.
3. Gewählte „Foto“-Datei ist kein Bild oder lässt sich nicht dekodieren: Meldung für diese Datei, die übrigen Fotos werden trotzdem verarbeitet. → Test in Task 13.
4. Letzte verbleibende Seite löschen: wird verweigert, ein PDF ohne Seiten entsteht nie. → Test in Task 3.
5. Formularfeld mit mehreren Widgets gleichen Namens sowie schreibgeschützte Felder: Wert erscheint in allen Widgets; schreibgeschützte Felder sind nicht editierbar und bleiben unverändert. → Tests in Task 8.

---

## File Structure

```
index.html                 Gerüst der Seite, lädt js/main.js
manifest.webmanifest       Web-App-Manifest (Task 16)
sw.js                      Service Worker (Task 16)
css/app.css                gesamtes Aussehen, Mac- und iPhone-Layout
vendor/pdfjs/              pdf.min.mjs, pdf.worker.min.mjs
vendor/pdf-lib/            pdf-lib.esm.min.js
js/main.js                 verdrahtet alles; einziger Ort mit globalem Zustand
js/model.js                state, Aktionen, Rückgängig/Wiederholen (rein)
js/coords.js               Bildschirm ↔ PDF inkl. Drehung und Box-Ursprung (rein)
js/renderplan.js           berechnet Canvas-Grössen für grosse Seiten (rein)
js/viewer.js               pdf.js laden, Seiten zeichnen, Zoom, Scroll
js/overlay.js              SVG-Ebene: Elemente zeichnen, auswählen, ziehen
js/toolbar.js              Werkzeugleiste und Optionen (Farbe, Stärke, Grösse)
js/tools/text.js           freier Text, „Heute“, Häkchen/Kreuz
js/tools/markup.js         Leuchtstift, Unterstreichen, Durchstreichen
js/tools/note.js           Bemerkung
js/tools/shapes.js         Pfeil, Rechteck, Kreis/Oval, Freihand
js/tools/cloud.js          Änderungswolke mit Beschriftung
js/tools/signature.js      Unterschrift zeichnen, merken, platzieren
js/tools/photo.js          Fotoauswahl, Qualitätsdialog, Fotoseiten-Dialog
js/forms.js                Formularfelder erkennen und als Eingaben anzeigen
js/pagespanel.js           Seitenübersicht: drehen, löschen, sortieren, anhängen
js/images.js               Fotos verkleinern, Grösse schätzen
js/photopages.js           Raster-Layout und PDF der Fotoseiten
js/cloudpath.js            Geometrie des Wolkenrands (rein)
js/export/index.js         exportPdf: Seiten, Formular, Elemente
js/export/elements.js      je Elementtyp: Zeichenoperatoren + Anmerkungs-Dict
js/export/pdfops.js        Hilfen: Operatoren, AP-Stream, WinAnsi-Bereinigung
js/storage.js              IndexedDB: Unterschriften, Zwischenstand
js/save.js                 Dateiname, Speichern/Teilen/Download
js/messages.js             alle deutschen Meldungstexte an einem Ort
tests/index.html           Testseite
tests/runner.js            test(), assert…, Ausgabe
tests/fixtures.js          erzeugt Test-PDFs mit pdf-lib
tests/*.test.js            je Modul eine Datei
```

## Gemeinsame Typen (gelten für alle Tasks)

```js
// state
{
  docs: { [docId]: { bytes: Uint8Array, name: string } },   // docId 'd1' ist das Hauptdokument
  pages: [{ id, docId, srcIndex, addRotation /* 0|90|180|270 */ }],
  elements: [Element],
  formValues: { [fieldName]: string | boolean },            // nur Felder von 'd1'
  images: { [imageId]: { bytes: Uint8Array, mime: 'image/jpeg'|'image/png', width, height } },
  dirty: boolean
}

// Element: gemeinsame Felder { id, pageId, type } plus je Typ
'text'      { x, y, w, text, size /*pt, Standard 12*/, color }          // x,y = oben links der ersten Zeile
'mark'      { x, y, size /*Standard 14*/, kind: 'check'|'cross', color }
'highlight' | 'underline' | 'strike'  { quads: [[x1,y1,x2,y2,x3,y3,x4,y4]], color }
'note'      { x, y, text }
'line'      { x1, y1, x2, y2, arrow: boolean, color, width }
'rect' | 'ellipse'  { rect: [x0,y0,x1,y1], color, width }
'ink'       { points: [[x,y]], color, width }
'cloud'     { rect: [x0,y0,x1,y1], color, width, label: { x, y, text, size } }
'signature' | 'image'  { rect: [x0,y0,x1,y1], imageId }
```

Farben sind `[r,g,b]` mit Werten 0–1. Standardfarben: Text und Linien `[0,0,0]`, Wolke `[0.85,0,0]`, Leuchtstift Gelb `[1,0.92,0.23]`, Grün `[0.55,0.9,0.45]`, Rosa `[1,0.6,0.8]`, Blau `[0.5,0.8,1]`. Quad-Reihenfolge wie im PDF üblich: oben links, oben rechts, unten links, unten rechts.

Tests laufen so (in jedem Task „Tests ausführen“ genannt): Server im Projektordner starten (`python3 -m http.server 8000`), `http://localhost:8000/tests/?only=<name>` im Browser öffnen, `#summary` lesen. Bestanden heisst: `ALLE BESTANDEN: <n>`. Fehlgeschlagen: `FEHLER: <k> von <n>` mit Liste darunter.

---

### Task 1: Gerüst, Bibliotheken, Testseite

**Files:**
- Create: `index.html`, `css/app.css`, `js/main.js`, `js/messages.js`, `tests/index.html`, `tests/runner.js`, `tests/runner.test.js`, `.gitignore`, `.claude/launch.json`
- Create (Download): `vendor/pdfjs/pdf.min.mjs`, `vendor/pdfjs/pdf.worker.min.mjs`, `vendor/pdf-lib/pdf-lib.esm.min.js`

**Interfaces:**
- Produces: `tests/runner.js` exportiert `test(name: string, fn: () => void|Promise<void>)`, `assert(cond, msg?)`, `assertEqual(actual, expected, msg?)` (Vergleich über `JSON.stringify`), `assertClose(actual: number|number[], expected, eps = 0.01)`, `assertThrows(fn, codeOrText)`. `tests/index.html` importiert alle `*.test.js`; `?only=<name>` lädt nur `tests/<name>.test.js`. `js/messages.js` exportiert `MSG`, ein Objekt mit allen Meldungstexten.

- [ ] **Step 1:** `git init`, `.gitignore` mit `.DS_Store`.
- [ ] **Step 2:** Auftraggeber um Zustimmung zum Download bitten, dann laden (Quelle jsDelivr, zusammen rund 2 MB):

```bash
curl -fL -o vendor/pdfjs/pdf.min.mjs https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.min.mjs
curl -fL -o vendor/pdfjs/pdf.worker.min.mjs https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs
curl -fL -o vendor/pdf-lib/pdf-lib.esm.min.js https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.esm.min.js
```

- [ ] **Step 3:** `tests/runner.test.js` schreiben: ein Test, der `assertEqual(1+1, 2)` prüft, und einer, der prüft, dass `assertThrows(() => { throw new Error('x') }, 'x')` nicht wirft.
- [ ] **Step 4:** Tests ausführen (`?only=runner`). Erwartet: Seite fehlt bzw. Importfehler.
- [ ] **Step 5:** `tests/runner.js` und `tests/index.html` bauen; `index.html` mit leerem Gerüst (`<header id="topbar">`, `<main id="viewer">`, `<nav id="tools">`), das `js/main.js` als Modul lädt. `.claude/launch.json` mit einer Konfiguration `pdf-werkzeug` (`python3 -m http.server 8000`, Port 8000).
- [ ] **Step 6:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 2`. Zusätzlich in der Konsole prüfen, dass `import('/vendor/pdf-lib/pdf-lib.esm.min.js')` und `import('/vendor/pdfjs/pdf.min.mjs')` ohne Fehler auflösen.
- [ ] **Step 7:** Commit `Gerüst, Bibliotheken und Testseite`.

### Task 2: Koordinaten

**Files:** Create `js/coords.js`, `tests/coords.test.js`

**Interfaces:**
- Produces: `makeTransform({ box: [x0,y0,x1,y1], rotation: 0|90|180|270, scale: number }) -> { width, height, toScreen([x,y]) -> [sx,sy], toPdf([sx,sy]) -> [x,y], rectToScreen([x0,y0,x1,y1]) -> { left, top, width, height } }`. `rotation` ist die Gesamtdrehung (Datei + `addRotation`), im Uhrzeigersinn. Bildschirm: Ursprung oben links, y nach unten, CSS-Pixel.

- [ ] **Step 1: Tests schreiben**

```js
const t = (rotation, scale = 1, box = [0, 0, 600, 800]) => makeTransform({ box, rotation, scale });
test('rot 0', () => { assertClose(t(0).toScreen([0, 800]), [0, 0]); assertClose(t(0).toScreen([600, 0]), [600, 800]); });
test('rot 90', () => { const m = t(90); assertEqual([m.width, m.height], [800, 600]);
  assertClose(m.toScreen([0, 0]), [0, 0]); assertClose(m.toScreen([0, 800]), [800, 0]); assertClose(m.toScreen([600, 0]), [0, 600]); });
test('rot 180', () => { assertClose(t(180).toScreen([0, 0]), [600, 0]); });
test('rot 270', () => { assertClose(t(270).toScreen([0, 0]), [800, 600]); });
test('Box-Ursprung', () => { assertClose(t(0, 1, [10, 20, 610, 820]).toScreen([10, 820]), [0, 0]); });
test('Massstab', () => { assertClose(t(0, 2).toScreen([600, 0]), [1200, 1600]); });
test('hin und zurück', () => { for (const r of [0, 90, 180, 270]) { const m = t(r, 1.5, [10, 20, 610, 820]);
  assertClose(m.toPdf(m.toScreen([123, 456])), [123, 456]); } });
test('rectToScreen rot 90', () => { assertEqual(t(90).rectToScreen([0, 0, 100, 50]), { left: 0, top: 0, width: 50, height: 100 }); });
```

- [ ] **Step 2:** Tests ausführen (`?only=coords`). Erwartet: Fehler, Modul fehlt.
- [ ] **Step 3:** `makeTransform` umsetzen.
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 8`.
- [ ] **Step 5:** Commit `Koordinaten-Umrechnung`.

### Task 3: Modell mit Rückgängig

**Files:** Create `js/model.js`, `tests/model.test.js`

**Interfaces:**
- Produces:
  - `createState(bytes: Uint8Array, name: string, pageCount: number) -> state` (Hauptdokument `d1`, Seiten-IDs `p1…`).
  - `createStore(state) -> { get(), dispatch(action), undo(), redo(), canUndo(), canRedo(), subscribe(fn) }`. Verlauf höchstens 100 Schritte. `dispatch` setzt `dirty = true`.
  - Aktionen: `{type:'addElement', element}`, `{type:'updateElement', id, patch}`, `{type:'removeElement', id}`, `{type:'setFormValue', name, value}`, `{type:'addImage', id, image}`, `{type:'rotatePage', pageId, by: 90|-90}`, `{type:'removePage', pageId}`, `{type:'movePage', pageId, toIndex}`, `{type:'appendDoc', docId, bytes, name, pageCount, afterPageId}`, `{type:'markSaved'}`.
  - `newId(prefix) -> string`.
  - `updateElement` mit `coalesceKey` im Action-Objekt fasst aufeinanderfolgende Aktionen gleichen Schlüssels zu einem Rückgängig-Schritt zusammen (für Ziehen und Tippen).

- [ ] **Step 1: Tests schreiben** – je ein Test mit diesen Zusicherungen:
  - `addElement` dann `undo()` → `elements.length === 0`; `redo()` → `1`.
  - `removePage` entfernt auch alle Elemente dieser Seite; `undo()` bringt Seite und Elemente zurück, an derselben Position.
  - `removePage` bei nur einer Seite wirft einen Fehler mit `code === 'LAST_PAGE'`; der Zustand bleibt gleich.
  - `rotatePage` viermal `by: 90` → `addRotation === 0`; `by: -90` von 0 → `270`.
  - `movePage` von Index 0 nach 2 bei drei Seiten → Reihenfolge `p2,p3,p1`.
  - `appendDoc` mit `pageCount: 2, afterPageId: 'p1'` bei drei Seiten → fünf Seiten, neue an Index 1 und 2 mit `srcIndex` 0 und 1.
  - Drei `updateElement` mit gleichem `coalesceKey` → ein `undo()` stellt den Ausgangswert her.
  - 101 `addElement` → 100 `undo()` möglich, das 101. nicht.
  - `markSaved` → `dirty === false`, und ist kein Rückgängig-Schritt.
- [ ] **Step 2:** Tests ausführen (`?only=model`). Erwartet: Fehler.
- [ ] **Step 3:** `js/model.js` umsetzen; Zustand unveränderlich behandeln (neue Objekte je Aktion), `docs.bytes` und `images.bytes` nie kopieren.
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 9`.
- [ ] **Step 5:** Commit `Modell mit Rückgängig`.

### Task 4: Anzeige – öffnen, zeichnen, zoomen

**Files:** Create `js/renderplan.js`, `js/viewer.js`, `tests/fixtures.js`, `tests/renderplan.test.js`, `tests/viewer.test.js`; Modify `js/main.js`, `js/messages.js`, `css/app.css`, `index.html`

**Interfaces:**
- Consumes: `makeTransform`, `createState`, `createStore`.
- Produces:
  - `planRender({ pageW, pageH, scale, dpr, view: { x, y, w, h } | null }) -> { base: { w, h, scale }, detail: { x, y, w, h, scale } | null }`. Masse in CSS-Pixeln bei `scale`; `w,h` der Ergebnisse sind Canvas-Pixel. Konstanten `MAX_CANVAS_PIXELS = 5_000_000`, `MAX_CANVAS_SIDE = 4096`.
  - `openPdf(bytes: Uint8Array) -> Promise<{ pdf, pageCount, pageInfo(i) -> { box, rotation } }>`; wirft Fehler mit `code` `'NOT_PDF' | 'PASSWORD' | 'XFA'`.
  - `createViewer(container, store, getPdfFor(docId)) -> { setScale(s), getScale(), fitWidth(), scrollToPage(pageId), transformFor(pageId), pageElement(pageId), onPageRendered(fn), refresh() }`. Jede Seite ist ein `<section class="page" data-page-id>` mit `canvas.base`, `canvas.detail`, `div.textLayer`, `div.formLayer`, `svg.overlay` in dieser Reihenfolge.
  - `tests/fixtures.js`: `makeFormPdf()` (A4; Textfelder `Name`, `Datum`, `Bemerkung` mehrzeilig; zwei Widgets mit gleichem Namen `Ort` auf Seite 1 und 2; schreibgeschütztes Feld `Nummer` mit Wert `4711`; Ankreuzfeld `Einverstanden`; Optionsgruppe `Anrede` mit `Herr`/`Frau`; Auswahlfeld `Land` mit `CH`,`DE`,`AT`; Unterschriftsfeld `Unterschrift`), `makeScanPdf()` (A4, nur ein eingebettetes Bild, kein Text), `makePlanPdf()` (A1 quer 2384×1684 pt, 2000 Linien und 50 Textstücke), `makeRotatedPdf()` (A4 mit `/Rotate 90` und MediaBox `[10 20 605 862]`), `makeTextPdf(pages = 3)` (je Seite drei Zeilen Helvetica 12, Text `Seite n Zeile m`). Alle liefern `Promise<Uint8Array>`.

- [ ] **Step 1: Tests für `planRender` schreiben**

```js
test('kleine Seite: nur Basis, volle Schärfe', () => {
  const r = planRender({ pageW: 600, pageH: 800, scale: 1, dpr: 2, view: null });
  assertEqual([r.base.w, r.base.h, r.detail], [1200, 1600, null]); });
test('grosse Seite: Basis gedeckelt, Seitenverhältnis bleibt', () => {
  const r = planRender({ pageW: 9536, pageH: 6736, scale: 4, dpr: 3, view: { x: 1000, y: 1000, w: 390, h: 700 } });
  assert(r.base.w * r.base.h <= 5_000_000); assert(r.base.w <= 4096 && r.base.h <= 4096);
  assertClose(r.base.w / r.base.h, 9536 / 6736, 0.01);
  assert(r.detail !== null); assert(r.detail.w * r.detail.h <= 5_000_000); });
test('Ausschnitt wird auf die Seite begrenzt', () => {
  const r = planRender({ pageW: 9536, pageH: 6736, scale: 4, dpr: 3, view: { x: 9400, y: 6600, w: 390, h: 700 } });
  assert(r.detail.x + r.detail.w / r.detail.scale <= 9536 + 0.01); });
```

- [ ] **Step 2: Tests für `openPdf` schreiben** (`tests/viewer.test.js`): `makeTextPdf(3)` → `pageCount === 3`; `makeRotatedPdf()` → `pageInfo(0)` gleich `{ box: [10,20,605,862], rotation: 90 }`; `new Uint8Array(0)` → Fehler mit `code 'NOT_PDF'`; Bytes von `'Hallo'` → `'NOT_PDF'`; die ersten 200 Bytes eines gültigen PDFs → `'NOT_PDF'`.
- [ ] **Step 3:** Tests ausführen (`?only=renderplan`, `?only=viewer`). Erwartet: Fehler.
- [ ] **Step 4:** `tests/fixtures.js`, `js/renderplan.js`, `openPdf` umsetzen. pdf.js: `GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs'` relativ zur Seite auflösen (`new URL(..., import.meta.url)`), damit es unter einem Unterpfad von GitHub Pages läuft. `PasswordException` → `'PASSWORD'`; `pdf.allXfaHtml` bzw. `isPureXfa` → `'XFA'`; alles andere → `'NOT_PDF'`.
- [ ] **Step 5:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 3` und `ALLE BESTANDEN: 5`.
- [ ] **Step 6:** `createViewer` umsetzen: Seiten untereinander, nur sichtbare Seiten zeichnen (`IntersectionObserver`), Basis-Canvas nach `planRender`, Detail-Canvas für den sichtbaren Ausschnitt nach Scroll-/Zoom-Ende (150 ms Ruhe). Zoom: Mac per Knöpfe und `Ctrl`+Rad, Touch per Zwei-Finger-Geste (während der Geste CSS-Transform, danach neu zeichnen). Zoombereich 25 % bis 800 %. Startansicht: Seitenbreite einpassen.
- [ ] **Step 7:** `js/main.js`: Startseite mit Knopf „PDF öffnen“ (`<input type="file" accept="application/pdf">`), Ziehen und Ablegen auf dem Mac. Meldungen in `MSG`: `NOT_PDF` „Diese Datei ist kein lesbares PDF.“, `PASSWORD` „Dieses PDF ist passwortgeschützt. Das kann die App noch nicht.“, `XFA` „Dieses Formular nutzt ein altes Adobe-Format (XFA) und kann hier nicht ausgefüllt werden.“ Nach einer Meldung bleibt die Startseite bedienbar.
- [ ] **Step 8:** Im Browser prüfen, in Fenstergrösse Mac und in 390×844: alle fünf Fixture-PDFs öffnen (Testseite bietet dafür Links „Fixture herunterladen“). `makePlanPdf` bei 800 % bleibt scharf und stürzt nicht ab; `makeRotatedPdf` steht quer und vollständig.
- [ ] **Step 9:** Commit `Anzeige mit Zoom und grossen Seiten`.

### Task 5: Speichern und Bedienoberfläche

**Files:** Create `js/save.js`, `js/export/index.js`, `js/toolbar.js`, `tests/save.test.js`, `tests/export.test.js`; Modify `js/main.js`, `css/app.css`, `index.html`

**Interfaces:**
- Produces:
  - `outputName(name: string) -> string`.
  - `saveBytes(bytes: Uint8Array, name: string) -> Promise<'saved'|'shared'|'downloaded'|'cancelled'>`: `showSaveFilePicker`, sonst `navigator.share({ files })` wenn `navigator.canShare` es erlaubt, sonst Download-Link.
  - `exportPdf(state, { flatten = false } = {}) -> Promise<{ bytes: Uint8Array, warnings: string[] }>`. In diesem Task: Hauptdokument laden und unverändert speichern; spätere Tasks erweitern.
  - `createToolbar(root, { onTool(name), onOption(key, value) }) -> { setActive(name), setOptions(toolName) }`. Werkzeugnamen: `hand,text,mark,highlight,underline,strike,note,cloud,signature,photo,line,arrow,rect,ellipse,ink`.

- [ ] **Step 1: Tests schreiben**

```js
test('Name', () => { assertEqual(outputName('Plan.pdf'), 'Plan-bearbeitet.pdf'); assertEqual(outputName('Plan.PDF'), 'Plan-bearbeitet.pdf');
  assertEqual(outputName('Plan-bearbeitet.pdf'), 'Plan-bearbeitet.pdf'); assertEqual(outputName('Plan'), 'Plan-bearbeitet.pdf'); });
test('Export ohne Änderung bleibt lesbar', async () => { const src = await makeTextPdf(3);
  const { bytes, warnings } = await exportPdf(createState(src, 'a.pdf', 3));
  assertEqual((await openPdf(bytes)).pageCount, 3); assertEqual(warnings, []); });
test('Export verändert die Original-Bytes nicht', async () => { const src = await makeTextPdf(1); const copy = src.slice();
  await exportPdf(createState(src, 'a.pdf', 1)); assertEqual(Array.from(src), Array.from(copy)); });
```

- [ ] **Step 2:** Tests ausführen (`?only=save`, `?only=export`). Erwartet: Fehler.
- [ ] **Step 3:** `js/save.js` und `exportPdf` umsetzen (`PDFDocument.load(bytes, { updateMetadata: false })`).
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 1` und `ALLE BESTANDEN: 2`.
- [ ] **Step 5:** Oberfläche nach den Skizzen im Design: oben Öffnen, Speichern, Rückgängig, Wiederholen, Seiten, Zoom; Werkzeugleiste oben (ab 768 px Breite) bzw. unten, horizontal scrollbar (darunter). Symbole als Inline-SVG, jeder Knopf mit `aria-label` und `title` auf Deutsch. Beim Speichern ein Blatt mit dem Schalter „Endgültig einbetten“ (aus) und dem Dateinamen. `beforeunload`-Warnung, solange `state.dirty`.
- [ ] **Step 6:** Im Browser prüfen: öffnen → speichern → Ergebnis wieder öffnen, in beiden Fenstergrössen; alle Knöpfe in 390×844 mindestens 44×44 px.
- [ ] **Step 7:** Commit `Speichern und Bedienoberfläche`.

### Task 6: Bereitstellung auf GitHub Pages

**Files:** Create `README.md` (drei Zeilen: was es ist, lokal starten, Tests)

Dieser Task braucht den Auftraggeber. Nichts pushen, bevor er im Chat zugestimmt hat.

- [ ] **Step 1:** Prüfen, dass kein Pfad im Projekt mit `/` beginnt (`grep -rn "['\"]/[a-z]" index.html js css`); alle Verweise relativ, weil die App unter `https://<konto>.github.io/<repo>/` liegt.
- [ ] **Step 2:** Auftraggeber anleiten: GitHub-Konto anlegen (falls keines), neues **öffentliches** Repository mit unauffälligem Namen erstellen, danach unter Settings → Pages die Quelle „Deploy from a branch“, Branch `main`, Ordner `/` wählen. Hinweis an ihn: Im Repository liegt nur Programmcode, nie ein Dokument. Anmeldung und Zugangsdaten gibt er selbst ein.
- [ ] **Step 3:** Nach seiner Zustimmung: `git remote add origin <seine URL>`, `git push -u origin main`.
- [ ] **Step 4:** Die Pages-Adresse am Mac öffnen: Fixture öffnen und speichern klappt. Auftraggeber bittet man, dieselbe Adresse am iPhone zu öffnen, ein PDF aus „Dateien“ zu öffnen und über das Teilen-Menü zu speichern. Sein Ergebnis abwarten und festhalten.
- [ ] **Step 5:** Commit `README`.

Ab hier gilt für jeden Task: nach dem Commit pushen (Zustimmung dafür einmal in Step 2 einholen) und die neue Funktion am echten iPhone durch den Auftraggeber gegenprüfen lassen, wenn er gerade erreichbar ist; sonst in der Abschlussliste von Task 17 sammeln.

### Task 7: Ebene, freier Text, Häkchen – und das Export-Gerüst für Elemente

**Files:** Create `js/overlay.js`, `js/tools/text.js`, `js/export/elements.js`, `js/export/pdfops.js`, `tests/pdfops.test.js`, `tests/export-text.test.js`; Modify `js/export/index.js`, `js/main.js`, `js/toolbar.js`, `css/app.css`

**Interfaces:**
- Consumes: `createViewer().transformFor`, `pageElement`, Store.
- Produces:
  - `toWinAnsi(text: string) -> { text: string, replaced: boolean }` – ersetzt jedes Zeichen ausserhalb von WinAnsi durch `?`; Zeilenumbrüche bleiben.
  - `todayString(date = new Date()) -> string` im Format `TT.MM.JJJJ`.
  - `renderElement(el, ctx) -> { subtype: string, rect: [x0,y0,x1,y1], ops: string, resources: object, extra: object } | null`. `ops` sind PDF-Inhaltsoperatoren im Benutzerraum der Seite; `ctx = { doc, fonts: { helv }, state, warn(msg) }`. Registrierung je Typ: `registerRenderer(type, fn)`.
  - In `exportPdf`: für jedes Element (ausser `signature`, `image`) bei `flatten: false` eine Anmerkung mit `/Subtype`, `/Rect`, `/F 4`, `/M`, `/NM` (= Element-ID), `/AP << /N formXObject >>` (BBox = `rect`, Matrix so, dass `ops` unverändert gelten) plus `extra`; bei `flatten: true` werden dieselben `ops` zwischen `q`/`Q` an den Seiteninhalt angehängt. Seitenzuordnung über `state.pages`.
  - `createOverlay(viewer, store, { getTool }) -> { select(id), selectedId(), registerDrawer(type, fn(el, transform) -> SVGElement), registerTool(name, handlers) }`. `handlers = { onDown(pt, pageId, ev), onMove(pt), onUp(pt), cursor }` mit `pt` in PDF-Koordinaten. Im Werkzeug `hand`: Element antippen wählt aus; Ziehen verschiebt; Anfasser an Ecken ändern die Grösse; `Entf`/`Backspace` bzw. Papierkorb-Knopf löscht. Ein Rahmen mit 44-px-Anfassern auf Touch.
  - Renderer und Zeichner für `text` (Subtype `FreeText`, Helvetica, Zeilenabstand 1.2 × Grösse, Umbruch an `w`; `extra` enthält `/Contents` und `/DA`) und `mark` (Subtype `Ink`, Häkchen bzw. Kreuz als Linienzug, Strichstärke `size / 8`).

- [ ] **Step 1: Tests schreiben**

```js
test('WinAnsi', () => { assertEqual(toWinAnsi('Grösse äöü €'), { text: 'Grösse äöü €', replaced: false });
  assertEqual(toWinAnsi('ok ✓ 😀 Привет'), { text: 'ok ? ? ??????', replaced: true }); });
test('Heute', () => { assertEqual(todayString(new Date(2027, 0, 1)), '01.01.2027'); assertEqual(todayString(new Date(2027, 10, 23)), '23.11.2027'); });
```

`tests/export-text.test.js` (Hilfsfunktion `annotsOf(bytes, pageIndex)` liest mit pdf.js `page.getAnnotations()`):
  - Ein `text`-Element `{ x: 100, y: 700, w: 200, text: 'Hallo\nWelt', size: 12 }` auf Seite 1 von `makeTextPdf(2)` → genau eine Anmerkung auf Seite 1 mit `subtype 'FreeText'`, `hasAppearance === true`, `contentsObj.str === 'Hallo\nWelt'`, `rect[0] ≈ 100`, `rect[3] ≈ 700`; Seite 2 hat keine.
  - Dasselbe mit `flatten: true` → keine Anmerkung, und `page.getTextContent()` enthält `Hallo` und `Welt`.
  - Text `'ok ✓'` → Export wirft nicht, `warnings.length === 1`, `contentsObj.str === 'ok ?'`.
  - `mark` `{ x: 50, y: 50, size: 14, kind: 'check' }` → eine Anmerkung `subtype 'Ink'` mit `hasAppearance`.
  - Text auf `makeRotatedPdf()` bei PDF-Punkt `[100, 700]` → `rect[0] ≈ 100`, `rect[3] ≈ 700` (Modellkoordinaten werden unverändert geschrieben), und die Anmerkung trägt im AP eine Matrix, die den Text am Bildschirm aufrecht zeigt: über pdf.js gerendert liegt die Textgrundlinie waagrecht (Prüfung: AP-`Matrix` entspricht einer Drehung um 90°).
- [ ] **Step 2:** Tests ausführen (`?only=pdfops`, `?only=export-text`). Erwartet: Fehler.
- [ ] **Step 3:** `pdfops.js`, `elements.js`, Erweiterung von `exportPdf` umsetzen. Warnungstext in `MSG.CHAR_REPLACED`: „Einige Sonderzeichen liessen sich nicht speichern und wurden durch ? ersetzt.“ – wird nach dem Speichern einmal angezeigt.
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 2` und `ALLE BESTANDEN: 5`.
- [ ] **Step 5:** `overlay.js` und `tools/text.js` umsetzen. Textwerkzeug: Tippen legt ein Element an und öffnet ein `<textarea>` an der Stelle (Schriftgrösse ≥ 16 CSS-px, damit Safari nicht einzoomt); Verlassen des Felds übernimmt, leerer Text löscht das Element; Doppeltipp auf vorhandenen Text bearbeitet. Optionen: Grösse 8/10/12/14/18/24, Farbe Schwarz/Blau/Rot, Knopf „Heute“ fügt `todayString()` an der Schreibmarke ein. Häkchen-Werkzeug: Tippen setzt `mark`, Option Häkchen/Kreuz.
- [ ] **Step 6:** Im Browser prüfen: Text und Häkchen auf `makeScanPdf` und `makeRotatedPdf` setzen, verschieben, rückgängig, speichern; gespeicherte Datei in der App **und** in Vorschau (Mac) öffnen: Position und Aussehen stimmen.
- [ ] **Step 7:** Commit `Freier Text, Häkchen, Export-Gerüst`.

### Task 8: Formulare ausfüllen

**Files:** Create `js/forms.js`, `tests/forms.test.js`; Modify `js/export/index.js`, `js/viewer.js`, `js/main.js`, `css/app.css`

**Interfaces:**
- Consumes: `makeFormPdf`, `toWinAnsi`, `todayString`, Aktion `setFormValue`.
- Produces:
  - `readFields(pdf) -> Promise<[{ name, kind: 'text'|'checkbox'|'radio'|'choice'|'signature', pageIndex, rect, value, readOnly, multiline, options?: string[], exportValue?: string }]>` – ein Eintrag je Widget.
  - `mountFormLayer(pageEl, fieldsOfPage, transform, store, { onSignatureField(field) })` – HTML-Eingaben in `div.formLayer`, Werte aus `state.formValues`, sonst aus der Datei. Nur für Seiten von `d1`.
  - `exportPdf` schreibt `state.formValues` in die Felder von `d1` (Text, Ankreuzfeld, Optionsgruppe, Auswahl), aktualisiert die Feld-Appearances mit Helvetica, und ruft bei `flatten: true` `form.flatten()` auf.

- [ ] **Step 1: Tests schreiben** (`fieldValue(bytes, name)` liest über pdf-lib):
  - `readFields(makeFormPdf)` → Namen enthalten `Name, Datum, Bemerkung, Ort, Ort, Nummer, Einverstanden, Anrede, Anrede, Land, Unterschrift`; `Nummer.readOnly === true`; `Bemerkung.multiline === true`; `Land.options` gleich `['CH','DE','AT']`.
  - `formValues = { Name: 'Müller', Einverstanden: true, Anrede: 'Frau', Land: 'DE', Ort: 'Basel' }` → nach Export liefern die Felder genau diese Werte; beide `Ort`-Widgets (Seite 1 und 2) zeigen in pdf.js `fieldValue === 'Basel'`.
  - `formValues = { Nummer: '9' }` → Feld `Nummer` bleibt `4711`.
  - `formValues = { Name: 'A ✓' }` → kein Abbruch, Wert `A ?`, eine Warnung.
  - Nach Export ohne `flatten` gibt es das Feld `Name` noch; mit `flatten: true` hat das Dokument kein Formularfeld mehr und `getTextContent()` der Seite enthält `Müller`.
  - `formValues` mit einem Namen, den es nicht gibt → wird übergangen, kein Abbruch.
- [ ] **Step 2:** Tests ausführen (`?only=forms`). Erwartet: Fehler.
- [ ] **Step 3:** `readFields` (über `page.getAnnotations({ intent: 'display' })`, `subtype === 'Widget'`) und die Export-Erweiterung umsetzen.
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 6`.
- [ ] **Step 5:** `mountFormLayer` umsetzen: Eingaben liegen exakt über den Widgets, durchsichtiger Hintergrund mit leichtem Blau, Schrift ≥ 16 CSS-px im Fokus. Textfeld im Fokus zeigt daneben den Knopf „Heute“. Schreibgeschützte Felder ohne Eingabe. Tippen auf ein Unterschriftsfeld ruft `onSignatureField` (ab Task 9 belegt; bis dahin Hinweis „Unterschrift folgt“). Die von pdf.js gezeichneten Feldinhalte werden unterdrückt (`renderForms`/`annotationMode` so wählen, dass Werte nicht doppelt erscheinen).
- [ ] **Step 6:** Im Browser prüfen mit `makeFormPdf`: alle Feldarten ausfüllen, speichern, in Vorschau öffnen: Werte stehen in den Feldern und sind dort weiter änderbar; mit „Endgültig einbetten“ nicht mehr.
- [ ] **Step 7:** Commit `Formulare ausfüllen`.

### Task 9: Unterschrift

**Files:** Create `js/storage.js`, `js/tools/signature.js`, `tests/storage.test.js`, `tests/export-image.test.js`; Modify `js/coords.js` (`fitRect`), `js/export/index.js`, `js/forms.js`, `js/main.js`

**Interfaces:**
- Produces:
  - `storage.listSignatures() -> Promise<[{ id, name, png: Uint8Array, width, height }]>`, `saveSignature({ name, png, width, height }) -> Promise<id>`, `deleteSignature(id)`. IndexedDB-Datenbank `pdfwerkzeug`, Version 1, Stores `signatures` (keyPath `id`) und `draft`.
  - `trimInk(canvas) -> { png: Uint8Array, width, height }` – schneidet auf die gezeichnete Fläche zu, Hintergrund durchsichtig.
  - `fitRect(imgW, imgH, box: [x0,y0,x1,y1]) -> [x0,y0,x1,y1]` in `js/coords.js` – grösstes Rechteck mit dem Seitenverhältnis des Bildes, zentriert in `box`.
  - `exportPdf` zeichnet `signature`- und `image`-Elemente mit `page.drawImage` in den Seiteninhalt (bei jeder `flatten`-Einstellung), unter Beachtung der Seitendrehung, sodass das Bild am Bildschirm aufrecht steht.

- [ ] **Step 1: Tests schreiben:** In `storage.test.js` ein Test: Speichern/Listen/Löschen einer Unterschrift (Testdatenbank wird vorher geleert). In `export-image.test.js` drei Tests: `fitRect(200, 100, [0,0,100,100])` → `[0,25,100,75]` und `fitRect(100, 200, [0,0,100,100])` → `[25,0,75,100]`; Export mit einem `signature`-Element → keine Anmerkung; die Seite enthält ein Bild (pdf.js `getOperatorList()` enthält `OPS.paintImageXObject`); als dritter Test: ein PNG mit Alphakanal bleibt durchsichtig (eingebettetes Bild hat eine SMask).
- [ ] **Step 2:** Tests ausführen (`?only=storage`, `?only=export-image`). Erwartet: Fehler.
- [ ] **Step 3:** Umsetzen.
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 1` und `ALLE BESTANDEN: 3`.
- [ ] **Step 5:** Werkzeug: Blatt mit gemerkten Unterschriften (antippen = wählen, Papierkorb = löschen) und „Neue Unterschrift“: Zeichenfläche über die volle Breite, Strich Schwarz oder Blau, 2.5 px, geglättet (Pointer Events, `touch-action: none`), Knöpfe „Löschen“ und „Übernehmen“, Namensfeld mit Vorgabe „Unterschrift“ bzw. „Kürzel“. Nach der Wahl: Tippen auf die Seite platziert mit 160 pt Breite; danach verschieb- und skalierbar mit festem Seitenverhältnis. `onSignatureField`: gewählte Unterschrift per `fitRect` ins Feld setzen (gibt es mehrere, zuerst die Auswahl zeigen).
- [ ] **Step 6:** Im Browser prüfen, in 390×844 mit Touch-Emulation: zeichnen, merken, neu laden (ist noch da), platzieren, in Unterschriftsfeld setzen, speichern, in Vorschau ansehen.
- [ ] **Step 7:** Commit `Unterschrift`.

### Task 10: Leuchtstift, Unterstreichen, Durchstreichen

**Files:** Create `js/tools/markup.js`, `tests/markup.test.js`; Modify `js/viewer.js` (Textebene), `js/export/elements.js`

**Interfaces:**
- Produces:
  - `rectsToQuads(rects: [[x0,y0,x1,y1]]) -> quads` und `mergeLineRects(rects) -> rects` (fasst Rechtecke derselben Zeile zusammen: vertikale Überlappung > 50 %, horizontaler Abstand < 3 pt).
  - Renderer: `highlight` (Subtype `Highlight`, Füllung in Elementfarbe mit ExtGState `/BM /Multiply`), `underline` (Linie 1 pt an der Unterkante jedes Quads), `strike` (Linie 1 pt auf halber Höhe). `extra` enthält `/QuadPoints` und `/C`.
  - Textebene: `div.textLayer` je Seite über pdf.js `TextLayer`, auswählbar nur in diesen drei Werkzeugen.

- [ ] **Step 1: Tests schreiben:** `rectsToQuads([[10,20,110,32]])` → `[[10,32,110,32,10,20,110,20]]`. `mergeLineRects([[10,20,50,32],[51,20,110,32],[10,40,80,52]])` → zwei Rechtecke, das erste `[10,20,110,32]`. Export eines `highlight` mit einem Quad → Anmerkung `subtype 'Highlight'`, `hasAppearance`, `quadPoints` vorhanden, `color` ≈ Gelb. `underline` und `strike` analog mit ihren Subtypes `Underline` und `StrikeOut`. Mit `flatten: true` keine Anmerkung.
- [ ] **Step 2:** Tests ausführen (`?only=markup`). Erwartet: Fehler.
- [ ] **Step 3:** Umsetzen.
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 6`.
- [ ] **Step 5:** Werkzeug: Liegt unter dem Startpunkt auswählbarer Text, wird Text ausgewählt (Auswahl → `Range.getClientRects()` → PDF-Rechtecke → `mergeLineRects` → Element beim Loslassen). Sonst wird ein Balken gezogen: ein Quad vom Start- zum Endpunkt mit 14 pt Höhe (Leuchtstift) bzw. eine Linie (Unter-/Durchstreichen). Farbwahl Gelb, Grün, Rosa, Blau; Unter-/Durchstreichen Rot oder Schwarz.
- [ ] **Step 6:** Im Browser prüfen: auf `makeTextPdf` Text markieren, auf `makeScanPdf` Balken ziehen, am iPhone-Format mit Touch; gespeichert in Vorschau: der Text bleibt unter dem Gelb lesbar.
- [ ] **Step 7:** Commit `Leuchtstift, Unterstreichen, Durchstreichen`.

### Task 11: Bemerkung und Zeichenelemente

**Files:** Create `js/tools/note.js`, `js/tools/shapes.js`, `tests/shapes.test.js`; Modify `js/export/elements.js`

**Interfaces:**
- Produces: Renderer und Zeichner für `note` (Subtype `Text`, `/Name /Comment`, Symbol 20×20 pt gelb mit dunklem Rand, `extra` mit `/Contents`, `/T (PDF-Werkzeug)`), `line` (Subtype `Line`, `/L`, bei `arrow` `/LE [/None /OpenArrow]`; Pfeilspitze im AP: zwei Schenkel, Länge `max(8, 4 × width)`, Winkel 25°), `rect` (`Square`), `ellipse` (`Circle`, vier Bézier-Bögen, k = 0.5523), `ink` (`Ink`, `/InkList`, runde Enden). Alle mit `/C` und `/BS << /W width >>`.
- `simplifyPoints(points, tolerance = 0.5) -> points` (Douglas-Peucker).
- Bei `flatten: true` bleibt `note` eine Anmerkung, erhält aber `/F 196` (Print + ReadOnly + Locked); alle anderen werden eingezeichnet.

- [ ] **Step 1: Tests schreiben:** je Typ ein Export-Test auf Subtype und `hasAppearance`; `line` mit `arrow: true` → `lineEndings` gleich `['None','OpenArrow']`; `note` → `contentsObj.str` stimmt; `rect`-Anmerkung: `/Rect` umfasst `rect` plus halbe Strichstärke; `simplifyPoints` von 100 Punkten auf einer Geraden → 2 Punkte; `flatten: true` mit `note` + `rect` → genau eine Anmerkung (die Bemerkung).
- [ ] **Step 2:** Tests ausführen (`?only=shapes`). Erwartet: Fehler.
- [ ] **Step 3:** Umsetzen.
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 10`.
- [ ] **Step 5:** Werkzeuge: Bemerkung = Tippen setzt das Symbol und öffnet eine Sprechblase mit `<textarea>`; Tippen auf ein vorhandenes Symbol öffnet sie wieder. Formen = Ziehen vom Start- zum Endpunkt; `Shift` (Mac) hält Linien auf 45°-Schritte und macht Rechteck/Oval gleichseitig. Optionen: Farbe Schwarz/Rot/Blau/Grün, Stärke 1/2/4 pt.
- [ ] **Step 6:** Im Browser prüfen und gespeicherte Datei in Vorschau ansehen (Bemerkung dort als Kommentar lesbar).
- [ ] **Step 7:** Commit `Bemerkung und Zeichenelemente`.

### Task 12: Änderungswolke

**Files:** Create `js/cloudpath.js`, `js/tools/cloud.js`, `tests/cloud.test.js`; Modify `js/export/elements.js`

**Interfaces:**
- Produces:
  - `cloudArcs(rect: [x0,y0,x1,y1], bump = 14) -> [{ from: [x,y], to: [x,y], center: [x,y], r }]` – Bögen im Uhrzeigersinn um das Rechteck, beginnend oben links.
  - `cloudOps(rect, bump) -> string` (PDF-Pfadoperatoren) und `cloudSvgPath(rect, bump, transform) -> string`.
  - Renderer `cloud`: Subtype `Polygon`, `/Vertices` (vier Ecken), `/BE << /S /C /I 1 >>`, `/IT /PolygonCloud`, `/Rect` = `rect` nach aussen um `bump / 2 + width`. Die Beschriftung wird als eigene `FreeText`-Anmerkung geschrieben (Renderer von `text` wiederverwenden, Farbe der Wolke, `/NM` = `<id>-label`).

Algorithmus von `cloudArcs`, weil Signatur und Tests ihn nicht festlegen:

```js
// Je Kante: n = max(2, round(Kantenlänge / bump)); die Kante wird in n gleiche Stücke geteilt.
// Jedes Stück wird ein Halbkreis nach aussen: center = Mitte des Stücks, r = Stücklänge / 2.
// Kanten in der Reihenfolge oben (links→rechts), rechts (oben→unten), unten (rechts→links), links (unten→oben).
// cloudOps zeichnet jeden Halbkreis als zwei kubische Béziers (k = 0.5523) und schliesst den Pfad.
```

- [ ] **Step 1: Tests schreiben**

```js
test('Anzahl Bögen', () => { assertEqual(cloudArcs([0, 0, 140, 70], 14).length, 10 + 5 + 10 + 5); });
test('Mindestens zwei je Kante', () => { assertEqual(cloudArcs([0, 0, 10, 10], 14).length, 8); });
test('geschlossen', () => { const a = cloudArcs([0, 0, 140, 70], 14); assertClose(a[0].from, [0, 70]); assertClose(a[a.length - 1].to, [0, 70]);
  for (let i = 1; i < a.length; i++) assertClose(a[i].from, a[i - 1].to); });
test('Radius', () => { assertClose(cloudArcs([0, 0, 140, 70], 14)[0].r, 7); });
```

  Dazu Export: `cloud` mit `label.text 'Rev. B'` → zwei Anmerkungen (`Polygon` mit `hasAppearance`, `FreeText` mit `contentsObj.str === 'Rev. B'`); `flatten: true` → keine Anmerkung, Seitentext enthält `Rev. B`; leere Beschriftung → nur die `Polygon`-Anmerkung.
- [ ] **Step 2:** Tests ausführen (`?only=cloud`). Erwartet: Fehler.
- [ ] **Step 3:** Umsetzen.
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 7`.
- [ ] **Step 5:** Werkzeug: Rechteck aufziehen (kleiner als 20×20 pt wird verworfen); direkt danach ein Eingabefeld „Beschriftung“ (leer erlaubt). Die Beschriftung steht anfangs rechts oberhalb der Wolke (`x = x1 + 6`, `y = y1`, Grösse 12), liegt sie ausserhalb der Seite, dann innerhalb oben links. Sie ist einzeln verschiebbar; wird die Wolke verschoben, wandert sie mit. Doppeltipp auf die Beschriftung ändert den Text. Optionen: Farbe Rot/Blau/Grün/Schwarz, Stärke 1/2 pt.
- [ ] **Step 6:** Im Browser prüfen auf `makePlanPdf`; gespeichert in Vorschau ansehen: Wolkenrand und Beschriftung sichtbar.
- [ ] **Step 7:** Commit `Änderungswolke mit Beschriftung`.

### Task 13: Fotos

**Files:** Create `js/images.js`, `js/photopages.js`, `js/tools/photo.js`, `tests/images.test.js`, `tests/photopages.test.js`; Modify `js/main.js`, `js/messages.js`

**Interfaces:**
- Consumes: `fitRect`, `toWinAnsi`, Aktionen `addImage`, `addElement`, `appendDoc`.
- Produces:
  - `QUALITY = { klein: { maxSide: 1000, jpeg: 0.6 }, mittel: { maxSide: 2000, jpeg: 0.8 }, original: { maxSide: Infinity, jpeg: 0.92 } }`.
  - `fitSize(w, h, maxSide) -> { w, h }` (nie vergrössern, ganze Zahlen).
  - `estimateBytes(w, h, fileSize, quality) -> number`: `original` → `fileSize`; sonst `fitSize`-Fläche × 0.12 (`klein`) bzw. × 0.2 (`mittel`), höchstens `fileSize`.
  - `prepareImage(file: Blob, quality) -> Promise<{ bytes, mime, width, height }>`; wirft mit `code 'NOT_IMAGE'`. `original` + JPEG/PNG → Bytes unverändert; sonst über `createImageBitmap(file, { imageOrientation: 'from-image' })` und Canvas nach JPEG.
  - `prepareImages(files, quality, onProgress(done, total)) -> Promise<{ images: [...], failed: [{ name, code }] }>` – streng nacheinander.
  - `gridCells(perPage: 1|2|4|6) -> [{ x, y, w, h, captionY }]` auf A4 (595.28 × 841.89), Rand 36, Abstand 12, Bildunterschrift 18 pt hoch mit Schrift 10; Raster 1→1×1, 2→1×2, 4→2×2, 6→2×3 (Spalten×Zeilen), zeilenweise von oben links.
  - `buildPhotoPagesPdf(items: [{ image, caption }], perPage) -> Promise<{ bytes: Uint8Array, pageCount, warnings }>`.

- [ ] **Step 1: Tests schreiben**

```js
test('fitSize', () => { assertEqual(fitSize(4000, 3000, 1000), { w: 1000, h: 750 }); assertEqual(fitSize(3000, 4000, 2000), { w: 1500, h: 2000 });
  assertEqual(fitSize(800, 600, 1000), { w: 800, h: 600 }); });
test('Schätzung', () => { assertEqual(estimateBytes(4000, 3000, 5_000_000, 'original'), 5_000_000);
  assertEqual(estimateBytes(4000, 3000, 5_000_000, 'klein'), 90_000); assertEqual(estimateBytes(100, 100, 500, 'mittel'), 500); });
test('Raster', () => { for (const n of [1, 2, 4, 6]) { const c = gridCells(n); assertEqual(c.length, n);
  for (const k of c) { assert(k.x >= 36 && k.x + k.w <= 595.28 - 36 + 0.01); assert(k.captionY >= 36 && k.y + k.h <= 841.89 - 36 + 0.01); } } });
test('Raster 4: zweite Zelle rechts von der ersten, dritte darunter', () => { const c = gridCells(4); assert(c[1].x > c[0].x); assertClose(c[1].y, c[0].y); assert(c[2].y < c[0].y); });
```

  Dazu (Bilder im Test per Canvas erzeugt): `prepareImage` eines 4000×3000-JPEG mit `klein` → `width 1000`, `height 750`, `mime 'image/jpeg'`; mit `original` → Bytes identisch zur Eingabe; eine Textdatei → `code 'NOT_IMAGE'`. `prepareImages` mit [Bild, Textdatei, Bild] → `images.length === 2`, `failed.length === 1`, `onProgress` zuletzt mit `(3, 3)`. `buildPhotoPagesPdf` mit 5 Bildern und `perPage 4` → `pageCount 2`; mit 0 Bildern → Fehler `code 'NO_IMAGES'`; Bildunterschrift `'Mast ✓'` → kein Abbruch, eine Warnung; jedes Bild liegt vollständig in seiner Zelle mit erhaltenem Seitenverhältnis (geprüft über `fitRect`).
- [ ] **Step 2:** Tests ausführen (`?only=images`, `?only=photopages`). Erwartet: Fehler.
- [ ] **Step 3:** Umsetzen.
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 6` und `ALLE BESTANDEN: 6`.
- [ ] **Step 5:** Werkzeug: Knopf öffnet `<input type="file" accept="image/*" multiple>`; auf Touch-Geräten zusätzlich „Aufnehmen“ (`capture="environment"`). Danach ein Blatt: Qualität Klein/Mittel/Original mit „ca. x MB insgesamt“ (aus `estimateBytes`); bei einem Foto die Wahl „Auf diese Seite“ / „Als Fotoseite“, bei mehreren nur „Als Fotoseiten“ mit Raster 1/2/4/6 (Vorgabe 2), Liste der Fotos mit Miniatur, Feld für die Bildunterschrift, Ziehen zum Umsortieren, Entfernen. Fortschrittsbalken während `prepareImages`. „Auf diese Seite“: `image`-Element, 240 pt breit in der Mitte des sichtbaren Ausschnitts, festes Seitenverhältnis. „Als Fotoseiten“: `buildPhotoPagesPdf`, dann `appendDoc` hinter der aktuellen Seite. Meldung `MSG.PHOTO_FAILED(n)`: „n Datei(en) liessen sich nicht als Bild lesen und wurden ausgelassen.“
- [ ] **Step 6:** Im Browser prüfen: 12 Fotos als Fotoseiten mit Raster 4 (3 Seiten entstehen), ein Foto auf ein Formular; Dateigrösse der gespeicherten Datei mit Klein deutlich kleiner als mit Original.
- [ ] **Step 7:** Commit `Fotos mit Qualitätswahl und Fotoseiten`.

### Task 14: Seiten ordnen und PDFs zusammenfügen

**Files:** Create `js/pagespanel.js`, `tests/export-pages.test.js`; Modify `js/export/index.js`, `js/viewer.js`, `js/main.js`, `css/app.css`

**Interfaces:**
- Consumes: Aktionen `rotatePage`, `removePage`, `movePage`, `appendDoc`; `openPdf`.
- Produces:
  - `exportPdf` bildet `state.pages` ab: Seiten aus anderen Dokumenten per `doc.copyPages`, dann `setPageOrder(doc, refs: PDFRef[])` (setzt `/Kids` des Seitenbaums flach auf `refs`, `/Count`, und je Seite `/Parent`); `addRotation` wird zur vorhandenen `/Rotate` addiert (mod 360). Formularfelder von `d1`, deren sämtliche Widgets auf entfernten Seiten liegen, werden aus dem Formular entfernt; Widgets auf entfernten Seiten werden aus `/Kids` des Felds gelöst.
  - `createPagesPanel(root, store, viewer, { onAppend(file) })`.

- [ ] **Step 1: Tests schreiben** (Seitentext über pdf.js lesen; `makeTextPdf` schreibt `Seite n`):
  - Reihenfolge `p3,p1,p2` → exportierte Seiten tragen `Seite 3`, `Seite 1`, `Seite 2`.
  - `p2` entfernt → zwei Seiten, `Seite 1` und `Seite 3`.
  - `rotatePage p1 by 90` → `pageInfo(0).rotation === 90`; auf `makeRotatedPdf` (hat schon 90) → `180`.
  - `appendDoc` eines zweiten `makeTextPdf(2)` nach `p1` → fünf Seiten; ein Element auf einer angehängten Seite landet als Anmerkung auf genau dieser Seite.
  - `makeFormPdf` mit entfernter Seite 2 und `formValues.Ort = 'Basel'` → Export bricht nicht ab, Feld `Ort` hat ein Widget und den Wert `Basel`; exportierte Datei lässt sich mit pdf-lib erneut laden und `form.getFields()` wirft nicht.
  - Seite 1 von `makeFormPdf` entfernt → Felder, die nur dort lagen (`Name`), gibt es nicht mehr.
  - Dasselbe Dokument zweimal angehängt → Export gelingt, Seitenzahl stimmt.
- [ ] **Step 2:** Tests ausführen (`?only=export-pages`). Erwartet: Fehler.
- [ ] **Step 3:** Umsetzen.
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 7`.
- [ ] **Step 5:** Seitenübersicht: Mac als Leiste links (ein-/ausklappbar), iPhone als Blatt über die ganze Fläche. Miniaturen 120 px breit, träge gezeichnet. Je Seite: Links drehen, Rechts drehen, Löschen (bei einer einzigen Seite ausgegraut, `MSG.LAST_PAGE`: „Die letzte Seite lässt sich nicht löschen.“), Ziehen zum Umsortieren (Touch: langes Drücken). Knopf „PDF anhängen“ öffnet ein weiteres PDF und hängt es hinter die gewählte Seite; passwortgeschützte oder unlesbare Dateien zeigen die Meldungen aus Task 4. Die Anzeige im Hauptfenster folgt sofort; Formularebene nur für Seiten von `d1`.
- [ ] **Step 6:** Im Browser prüfen, beide Fenstergrössen; Rückgängig stellt gelöschte Seiten samt Markierungen wieder her.
- [ ] **Step 7:** Commit `Seiten ordnen und PDFs zusammenfügen`.

### Task 15: Zwischenstand sichern

**Files:** Create `tests/draft.test.js`; Modify `js/storage.js`, `js/main.js`, `js/messages.js`

**Interfaces:**
- Produces: `storage.saveDraft(state) -> Promise<boolean>` (`false` statt Fehler, wenn der Speicher nicht reicht), `loadDraft() -> Promise<{ state, savedAt } | null>`, `clearDraft()`. Ein einziger Eintrag unter dem Schlüssel `current`; `Uint8Array` werden direkt abgelegt.

- [ ] **Step 1: Tests schreiben:** speichern → laden liefert gleiche Seiten, Elemente, Formularwerte und byte-gleiche `docs.d1.bytes`; `clearDraft` → `loadDraft() === null`; zweites `saveDraft` ersetzt das erste; `saveDraft` mit einem Store, dessen `put` eine `QuotaExceededError` wirft (Store-Objekt im Test ersetzen) → Rückgabe `false`, kein Wurf.
- [ ] **Step 2:** Tests ausführen (`?only=draft`). Erwartet: Fehler.
- [ ] **Step 3:** Umsetzen. In `main.js`: 2 s nach der letzten Änderung sichern, ausserdem bei `visibilitychange` auf `hidden`. Beim Start mit vorhandenem Zwischenstand ein Band: „Letzten Arbeitsstand von <Datum, Uhrzeit> wiederherstellen?“ mit „Wiederherstellen“ und „Verwerfen“. Nach erfolgreichem Speichern der Datei und beim Öffnen eines neuen PDFs: `clearDraft`. Schlägt das Sichern fehl, einmal je Sitzung `MSG.DRAFT_FAILED`: „Der Arbeitsstand ist zu gross für die automatische Sicherung. Bitte regelmässig speichern.“
- [ ] **Step 4:** Tests ausführen. Erwartet: `ALLE BESTANDEN: 4`.
- [ ] **Step 5:** Im Browser prüfen: Elemente setzen, Tab schliessen, neu öffnen, wiederherstellen – Rückgängig-Verlauf ist dann leer, alles andere da.
- [ ] **Step 6:** Commit `Zwischenstand sichern`.

### Task 16: Offline und Home-Bildschirm

**Files:** Create `manifest.webmanifest`, `sw.js`, `icons/icon-192.png`, `icons/icon-512.png`, `icons/apple-touch-icon.png`; Modify `index.html`, `js/main.js`

**Interfaces:**
- Produces: Service Worker mit Cache-Namen `pdfwerkzeug-v1` und fester Liste aller Programmdateien (`PRECACHE`), Strategie „zuerst Cache, sonst Netz“; bei neuer Version alten Cache löschen. `manifest.webmanifest`: `name` „PDF-Werkzeug“, `short_name` „PDF“, `display` `standalone`, `start_url` `./`, `scope` `./`, `lang` `de`, Farben passend zu `css/app.css`.

- [ ] **Step 1:** Symbole erzeugen (einfaches Blatt-Symbol, per Canvas-Skript auf der Testseite als PNG herunterladbar, 192, 512 und 180 px) und ablegen.
- [ ] **Step 2:** `sw.js` und Manifest schreiben; Registrierung in `main.js` nur, wenn `location.protocol === 'https:'` oder Host `localhost`. `<meta name="apple-mobile-web-app-capable" content="yes">`, `<link rel="apple-touch-icon">`, `viewport` mit `viewport-fit=cover`; untere Werkzeugleiste mit `padding-bottom: env(safe-area-inset-bottom)`.
- [ ] **Step 3:** Prüfen, dass `PRECACHE` vollständig ist: auf der Testseite ein Test `precache`, der `sw.js` als Text lädt, die Liste ausliest und für jede Datei `fetch` mit Status 200 erwartet, und umgekehrt jede von `index.html` und den Modulen importierte Datei in der Liste findet.
- [ ] **Step 4:** Tests ausführen (`?only=precache`). Erwartet: `ALLE BESTANDEN: 2`.
- [ ] **Step 5:** Im Browser prüfen: Seite laden, im Netzwerk-Tab „Offline“ setzen, neu laden – App startet, PDF öffnen und speichern geht. Im Netzwerk-Tab bei normaler Nutzung: keine Anfrage an fremde Hosts.
- [ ] **Step 6:** Commit und Push. Auftraggeber bitten: am iPhone „Zum Home-Bildschirm“, Flugmodus ein, App starten, PDF bearbeiten und speichern.

### Task 17: Gesamtdurchlauf

**Files:** Create `docs/abnahme-stufe-1.md`

- [ ] **Step 1:** Alle Tests ausführen (`http://localhost:8000/tests/`). Erwartet: `ALLE BESTANDEN: <Summe aller Tasks>`, in Chrome und in Safari.
- [ ] **Step 2:** Ein Dokument von Anfang bis Ende durchspielen, je einmal in Mac-Grösse und in 390×844: `makeFormPdf` öffnen, alle Felder füllen, Datum per „Heute“, unterschreiben, Text und Häkchen setzen, Leuchtstift, Bemerkung, Wolke mit Beschriftung, Pfeil, Rechteck, Oval, Freihand, ein Foto auf die Seite, vier Fotos als Fotoseiten, Seite drehen, Seiten umsortieren, zweites PDF anhängen, speichern – einmal ohne und einmal mit „Endgültig einbetten“.
- [ ] **Step 3:** Beide Ergebnisse in Vorschau (Mac) öffnen und mit der Ansicht in der App vergleichen: jedes Element an derselben Stelle, gleiche Farbe; ohne Einbetten sind Markierungen in Vorschau verschiebbar, mit Einbetten nicht. PDFgear ist auf dem Mac vorhanden: dieselbe Prüfung dort.
- [ ] **Step 4:** `docs/abnahme-stufe-1.md` schreiben: was geprüft wurde, was am echten iPhone noch durch den Auftraggeber zu prüfen ist (Liste aus den Tasks 6 bis 16), bekannte Grenzen aus dem Design.
- [ ] **Step 5:** Commit `Abnahme Stufe 1`. Auftraggeber um seine echten Beispiel-PDFs bitten und diese durchspielen, sobald sie da sind.
