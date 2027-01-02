# PDF-Werk Vermassung – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Auf Plänen einen Massstab festlegen, mit Lupe und Einrasten messen und Strecke, Kettenmass, Fläche und Winkel als echte Mass-Anmerkungen einzeichnen.

**Architecture:** Ein neuer Elementtyp `measure` im bestehenden Modell. Eine reine Rechenschicht (`js/measure.js`) liefert Werte und die Geometrie (Striche, Beschriftungen) eines Masses; Bildschirm-Zeichner und PDF-Renderer zeichnen beide nur diese Geometrie. Punkte werden über einen gemeinsamen Punktwähler gesetzt, der Lupe und Einrasten verbindet. Linien zum Einrasten kommen aus der Operatorliste von pdf.js.

**Tech Stack:** wie Stufe 1 (ES-Module ohne Build, pdf.js 4.10.38, pdf-lib 1.17.1, Tests auf der eigenen Testseite). Keine neue Bibliothek.

**Spec:** `docs/superpowers/specs/2027-01-02-vermassung-design.md` – vor jedem Task lesen. Dazu die Konventionen aus `docs/superpowers/plans/2027-01-01-pdf-werkzeug-stufe-1.md` (Global Constraints dort gelten weiter).

## Global Constraints

- Nichts verlässt das Gerät; keine Netzwerkaufrufe, keine neue Bibliothek, kein Build.
- Oberfläche Deutsch mit Schweizer Schreibweise (ss statt ß), Bezeichner Englisch, Kommentare Deutsch wie im Bestand.
- Koordinaten im Modell: PDF-Punkte im Benutzerraum der Quellseite, ohne Seitendrehung.
- Wahre Länge = Abstand in Punkten × `userUnit` der Seite × 25.4/72 mm × `scale.ratio`. `ratio` ist wahre Länge durch Papierlänge (1:100 → 100, 2:1 → 0.5).
- Ohne Massstab nie eine Zahl: weder am Bildschirm noch in der Datei.
- Dezimalpunkt, kein Tausendertrenner. Vorgaben: `m` 2 Stellen, `cm` 1, `mm` 0, Winkel 1.
- Geschrieben wird mit der Schrift aus `js/export/font.js` (`embedHelvetica`); Texte vorher durch `toWritable`.
- Anmerkungen immer mit `/AP /N`. Tippflächen am iPhone mindestens 44×44 CSS-Pixel.
- Freigabe-Regel: nach jeder Änderung an Programmdateien (alles ausser `tests/`, `docs/`) erst committen, dann `python3 tools/release.py`, dann `sw.js` committen. Neue Testdateien in `tests/manifest.js` eintragen; die Testzahl in `docs/abnahme-stufe-1.md` nachführen.
- Tests: `bash tests/run.sh <name>` für eine Datei, `bash tests/run.sh` für alle (rund 4 Minuten; die Ausgabe lesen, nicht durch `tail` leiten), `python3 tests/offline.py`. Chrome darf keinen Test als „nicht ausführbar“ melden.
- Tests fahren die App in einem iframe: Objekte von dort stammen aus einem anderen Fenster (`instanceof` über die Grenze schlägt fehl).
- Zweig `stufe-2`. Jedes `git push` braucht die ausdrückliche Zustimmung des Auftraggebers im Chat; `main` und `stufe-1` werden nicht angefasst.
- Öffentliches Repository: keine persönlichen Namen, E-Mail-Adressen oder lokalen Pfade in Dateien; keine echten PDFs des Auftraggebers einchecken.

## Review Focus

1. **Seite mit `/UserUnit` ≠ 1 oder versetzter `/CropBox`:** das Mass zeigt die wahre Länge, nicht die in Punkten. → Test in Task 1 (Rechnen) und Task 7 (in der App, Fixture mit beidem).
2. **Datei mit Massen in einer älteren Fassung der App geöffnet:** die Masse bleiben als Anmerkungen in der Datei und gehen beim Speichern nicht verloren. → Test in Task 8 (Version der Daten, ältere Leseregel nachgestellt).
3. **Mass in einem anderen Programm verändert:** beim Öffnen bleibt es fremde Anmerkung, wird nicht zurückgesetzt. → Test in Task 8.
4. **Plan mit sehr vielen Linien (Hunderttausende Abschnitte):** Scrollen und Zoomen bleiben flüssig, Einrasten schaltet sich mit Hinweis ab statt zu hängen. → Test in Task 3.
5. **Unbrauchbare Eingaben:** Massstab `1:0`, `abc`, leere oder negative Länge beim Kalibrieren, zwei gleiche Punkte, Fläche mit weniger als drei Ecken oder sich kreuzendem Umriss: kein Mass, verständlicher Hinweis, kein Absturz. → Tests in Task 1, 6, 7, 10.

---

## File Structure

```
js/measure.js              rein: Massstab, Einheiten, Werte, Geometrie eines Masses
js/planlines.js            Linien einer Seite aus der Operatorliste von pdf.js
js/snap.js                 rein: Suchraster über Abschnitte, nächstes Ende / nächste Kreuzung
js/loupe.js                Lupe: vergrösserter Ausschnitt einer Seite mit Fadenkreuz
js/pointpick.js            Punktwähler: Geste -> PDF-Punkt, mit Lupe und Einrasten
js/scalesheet.js           Blatt „Massstab“: eintippen, kalibrieren, korrigieren
js/tools/measure.js        Werkzeug und Zeichner für den Typ „measure“
js/export/measure.js       Renderer: Mass-Anmerkungen und Seiteninhalt
tests/measure.test.js, planlines.test.js, snap.test.js, loupe-ui.test.js,
tests/measure-ui.test.js, export-measure.test.js
```

Geändert: `js/model.js` (Massstab der Seite), `js/viewer.js` (`userUnit`, Ausschnitt zeichnen), `js/coords.js` (`userUnit` im Transform), `js/toolbar.js`, `js/main.js`, `js/overlay.js` (Griffe für mehr als zwei Punkte, Punktwähler beim Ziehen eines Griffs), `js/export/index.js`, `js/export/roundtrip.js`, `js/draftformat.js` (nur falls nötig), `index.html`, `css/app.css`, `tests/fixtures.js`, `tests/manifest.js`, `tests/e2e.test.js`.

## Datenformen (gelten für alle Tasks)

```js
// Massstab
{ ratio: 100, calibrated: false }

// Seite im Zustand: zusätzlich, fehlt solange keiner festgelegt ist
page.scale = { ratio, calibrated }

// Element
{ id, pageId, type: 'measure',
  kind: 'distance' | 'chain' | 'area' | 'angle',
  points: [[x, y], …],        // distance 2, chain ≥ 3, area ≥ 3, angle 3 (Schenkel, Scheitel, Schenkel)
  offset: 0,                   // pt, distance und chain: Masslinie quer zur Strecke versetzt (Vorzeichen: links der Richtung positiv)
  scale: { ratio, calibrated },// fehlt beim Winkel
  unit: 'm' | 'cm' | 'mm',     // fehlt beim Winkel
  decimals: 2,
  total: false,                // chain: Gesamtmass zeigen
  perimeter: false,            // area: Umfang zeigen
  color: [r, g, b], width: 1, size: 10 }   // Strich in pt, Schrift in pt
```

---

## Schritt 1: Massstab, Lupe, Einrasten, Strecke

### Task 1: Rechnen (`js/measure.js`)

**Files:** Create `js/measure.js`, `tests/measure.test.js`; Modify `tests/manifest.js`.

**Interfaces – Produces:**

```js
export const MM_PER_POINT = 25.4 / 72;
export const UNITS = { mm: 1, cm: 10, m: 1000 };           // mm je Einheit
export const DEFAULT_DECIMALS = { mm: 0, cm: 1, m: 2 };
export function parseScale(text)            // '1:100' | ' 1 : 2.5 ' | '2:1' -> { ratio, calibrated: false } | null
export function scaleLabel(scale)           // '1:100' | '2:1' | '≈ 1:98.7 (kalibriert)'
export function parseLength(text)           // '5' | '5.00 m' | '250cm' | '5,2 m' -> { mm } | null (ohne Einheit: Meter)
export function calibrate(a, b, userUnit, mm) // -> { ratio, calibrated: true } | null (gleiche Punkte, mm <= 0)
export function distanceMm(a, b, scale, userUnit)
export function chainFeet(points)           // -> Fusspunkte auf der Geraden durch points[0], points[1], in Reihenfolge entlang der Geraden
export function areaMm2(points, scale, userUnit)
export function perimeterMm(points, scale, userUnit)
export function angleDegrees(a, vertex, b)  // 0 … 180
export function selfIntersects(points)      // geschlossener Umriss
export function formatLength(mm, unit, decimals)   // '4.25 m'
export function formatArea(mm2, unit, decimals)    // '12.40 m²'
export function formatAngle(degrees, decimals)     // '37.5°'
// Alles, was von einem Mass zu zeichnen ist, im Benutzerraum der Seite.
// view: { userUnit, rotation, pageScale? } – rotation der Ansicht entscheidet, wie herum die Zahl steht;
// weicht el.scale.ratio von pageScale.ratio ab, folgt der Zahl der Massstab: '1.20 m (1:20)'.
export function measureGeometry(el, view)
// -> { strokes: [[[x, y], …], …],                 // Linienzüge (Masslinie, Endstriche, Hilfslinien, Umriss, Bogen)
//      labels: [{ text, at: [x, y], angle, anchor: 'middle' }], // at: Mitte der Grundlinie; angle in Grad im Benutzerraum
//      bounds: [x0, y0, x1, y1] }                  // umschliesst Striche und Beschriftungen
```

- [ ] **Step 1: Tests schreiben** – `tests/measure.test.js`, mindestens:

```js
test('Massstab lesen', () => {
  assertEqual(parseScale('1:100'), { ratio: 100, calibrated: false });
  assertEqual(parseScale(' 1 : 2.5 '), { ratio: 2.5, calibrated: false });
  assertEqual(parseScale('2:1'), { ratio: 0.5, calibrated: false });
  for (const bad of ['', 'abc', '1:0', '0:5', '1:-2', '100', '1:1e999']) assertEqual(parseScale(bad), null, bad);
});
test('Massstab anzeigen', () => {
  assertEqual([scaleLabel({ ratio: 100, calibrated: false }), scaleLabel({ ratio: 0.5, calibrated: false }),
    scaleLabel({ ratio: 98.6666, calibrated: true })], ['1:100', '2:1', '≈ 1:98.7 (kalibriert)']);
});
test('Strecke: 72 pt sind ein Zoll, mal Massstab und UserUnit', () => {
  const s = { ratio: 100, calibrated: false };
  assertClose(distanceMm([0, 0], [72, 0], s, 1), 2540, 1e-9);
  assertClose(distanceMm([10, 10], [10, 82], s, 2), 5080, 1e-9);
  assertEqual(formatLength(4250, 'm', 2), '4.25 m');
  assertEqual([formatLength(4254, 'cm', 1), formatLength(4254.4, 'mm', 0), formatLength(999.6, 'm', 0)], ['425.4 cm', '4254 mm', '1 m']);
});
test('Kalibrieren', () => {
  const s = calibrate([0, 0], [144, 0], 1, 5000);
  assertClose(distanceMm([0, 0], [144, 0], s, 1), 5000, 1e-9);
  assertEqual([s.calibrated, calibrate([1, 1], [1, 1], 1, 5000), calibrate([0, 0], [9, 0], 1, 0)], [true, null, null]);
  assertEqual([parseLength('5.00 m'), parseLength('250cm'), parseLength('5,2'), parseLength('-3 m'), parseLength('x')],
    [{ mm: 5000 }, { mm: 2500 }, { mm: 5200 }, null, null]);
});
test('Fläche, Umfang, Winkel', () => {
  const s = { ratio: 1, calibrated: false };
  const square = [[0, 0], [72, 0], [72, 72], [0, 72]];
  assertClose([areaMm2(square, s, 1), perimeterMm(square, s, 1)], [25.4 * 25.4, 4 * 25.4], 1e-9);
  assertClose(areaMm2([...square].reverse(), s, 1), 25.4 * 25.4, 1e-9); // Umlaufsinn egal
  assertEqual(formatArea(12_400_000, 'm', 2), '12.40 m²');
  assertClose([angleDegrees([1, 0], [0, 0], [0, 1]), angleDegrees([1, 0], [0, 0], [-1, 0]), angleDegrees([1, 0], [0, 0], [1, -1])], [90, 180, 45], 1e-9);
  assertEqual([selfIntersects(square), selfIntersects([[0, 0], [72, 72], [72, 0], [0, 72]])], [false, true]);
  assertEqual(formatAngle(37.46, 1), '37.5°');
});
test('Kettenmass: weitere Punkte senkrecht auf die erste Gerade bezogen, entlang geordnet', () => {
  assertClose(chainFeet([[0, 0], [100, 0], [40, 30], [160, -5]]).flat(), [0, 0, 40, 0, 100, 0, 160, 0], 1e-9);
});
test('Geometrie der Strecke: Zahl entlang der Linie, nie auf dem Kopf', () => {
  const el = { kind: 'distance', points: [[100, 100], [300, 100]], offset: 0, scale: { ratio: 100, calibrated: false }, unit: 'm', decimals: 2, width: 1, size: 10 };
  const flat = measureGeometry(el, { userUnit: 1, rotation: 0 });
  assertEqual([flat.labels.length, flat.labels[0].text, flat.labels[0].angle], [1, '7.06 m', 0]);
  const back = measureGeometry({ ...el, points: [[300, 100], [100, 100]] }, { userUnit: 1, rotation: 0 });
  assertEqual(back.labels[0].angle, 0); // umgekehrt gezogen: gleiche Leserichtung
  const up = measureGeometry({ ...el, points: [[100, 100], [100, 300]] }, { userUnit: 1, rotation: 0 });
  assertEqual(up.labels[0].angle, 90); // von rechts lesbar
  const turned = measureGeometry(el, { userUnit: 1, rotation: 180 });
  assertEqual(turned.labels[0].angle, 180); // auf der um 180° gedrehten Ansicht wieder aufrecht
  const off = measureGeometry({ ...el, offset: 20 }, { userUnit: 1, rotation: 0 });
  assert(off.strokes.length >= flat.strokes.length + 2, 'Hilfslinien fehlen');
  assertEqual(off.labels[0].text, '7.06 m'); // der Wert bleibt die Strecke zwischen den Punkten
});
```

  Dazu je ein Test für `measureGeometry` bei `chain` (eine Zahl je Abschnitt, mit `total` eine mehr), `area` (Zahl im Schwerpunkt, mit `perimeter` zweite Zeile `U 14.20 m`, waagrecht zur Ansicht) und `angle` (Bogen als Linienzug, `37.5°`), und dass ein Mass mit abweichendem Massstab `1.20 m (1:20)` zeigt, wenn `view.pageScale` gesetzt und verschieden ist.

- [ ] **Step 2:** `bash tests/run.sh measure` → FEHLER (Modul fehlt).
- [ ] **Step 3: `js/measure.js` schreiben.** Rein, ohne DOM und ohne pdf-lib. Breiten der Beschriftung über `layoutText`/`charWidth` aus `js/export/pdfops.js`. Endstriche: kurze Schrägstriche (45°) der Länge `3 × width + 4` pt, Abstand der Zahl von der Masslinie `0.3 × size`. Leserichtung: Winkel der Masslinie in der Ansicht auf den Bereich (−90°, 90°] bringen, bei genau senkrecht von rechts lesbar.
- [ ] **Step 4:** `bash tests/run.sh measure` → ALLE BESTANDEN.
- [ ] **Step 5:** Commit „Vermassung: Rechnen und Geometrie“.

### Task 2: Massstab der Seite im Modell, `userUnit` in der Ansicht

**Files:** Modify `js/model.js`, `js/viewer.js`, `js/coords.js`; Test `tests/model.test.js`, `tests/viewer.test.js`, `tests/draft.test.js`; `tests/fixtures.js` (`makePlanPdf`).

**Interfaces – Produces:**
- Aktion `{ type: 'setPageScale', pageId, scale }` setzt `page.scale` (ein Rückgängig-Schritt).
- Aktion `{ type: 'correctPageScale', pageId, scale }` setzt `page.scale` und ersetzt bei allen `measure`-Elementen der Seite, deren `scale.ratio` gleich dem bisherigen der Seite ist, den Massstab; ein Rückgängig-Schritt. Ohne bisherigen Massstab wie `setPageScale`.
- `openPdf(...).pageInfo(i)` liefert zusätzlich `userUnit` (aus pdf.js `page.userUnit`).
- `viewer.transformFor(pageId)` liefert zusätzlich `userUnit`; `makeTransform({ box, rotation, scale, userUnit = 1 })` reicht es durch.
- `tests/fixtures.js`: `makePlanPdf({ userUnit = 1, cropOffset = [0, 0], rotate = 0 } = {})` – eine Seite A3 quer mit bekannten Linien: Rechteck 200×100 pt bei (100, 100), eine Diagonale, zwei sich kreuzende Linien mit Kreuzung bei (400, 300), ein Rechteck über `re`, eine Linie in einem Form-XObject mit eigener Matrix, eine Linie unter `cm`. Liefert `{ bytes, ends: [[x, y], …], crossings: [[x, y], …] }` in Koordinaten des Benutzerraums.

- [ ] **Step 1: Tests** – Modell: `setPageScale` setzt, Rückgängig entfernt; `correctPageScale` bei zwei Massen 1:100 und einem 1:20 ändert genau die zwei, ein Rückgängig stellt alles her; Entwurf (`packDraft`/`unpack`) behält `page.scale`. Viewer: `pageInfo(0).userUnit` ist 2 bei `makePlanPdf({ userUnit: 2 })`, `transformFor(...).userUnit` ebenso.
- [ ] **Step 2:** rot. **Step 3:** umsetzen. **Step 4:** `bash tests/run.sh model`, `viewer`, `draft` grün.
- [ ] **Step 5:** Commit.

### Task 3: Linien des Plans und Einrasten (`js/planlines.js`, `js/snap.js`)

**Files:** Create `js/planlines.js`, `js/snap.js`, `tests/planlines.test.js`, `tests/snap.test.js`.

**Interfaces – Produces:**

```js
// snap.js (rein)
export function createSnapIndex(segments)   // segments: [[x1, y1, x2, y2], …] im Benutzerraum
// -> { nearest([x, y], radius, extra = []) -> { point: [x, y], kind: 'end' | 'cross' } | null, size }
// extra: weitere Punkte (schon gesetzte Messpunkte), zählen als 'end'. Enden gehen vor Kreuzungen;
// bei gleicher Art gewinnt der nähere.

// planlines.js
export const MAX_SEGMENTS = 150_000;
export async function readPlanLines(pdfPage)
// -> { segments, tooMany: boolean }  Gerade Abschnitte und die Sehnen von Kurven (nur deren Enden zählen:
//    Kurven liefern Abschnitte der Länge 0 an ihren Endpunkten), im Benutzerraum der Seite.
```

- pdf.js 4.10.38: `page.getOperatorList()`; Pfade stehen in `OPS.constructPath` (Argumente: Liste der Unterbefehle und Koordinaten), Matrizen in `OPS.transform`, `OPS.save`/`OPS.restore`, Form-XObjects in `OPS.paintFormXObjectBegin` (Matrix) / `End`. Das genaue Format **an der eingecheckten Datei `vendor/pdfjs/pdf.min.mjs` prüfen**, nicht aus dem Gedächtnis: zuerst einen Test schreiben, der die Operatorliste von `makePlanPdf()` ausgibt. Nur Pfade zählen, die gezeichnet werden (Strich oder Füllung), nicht Beschneidungspfade; Text zählt nicht.
- Suchraster: Zellen fester Grösse über die Seite; Kreuzungen werden nicht vorab für den ganzen Plan gerechnet, sondern bei `nearest` nur unter den Abschnitten der berührten Zellen.

- [ ] **Step 1: Tests** – `planlines`: alle `ends` und (über `createSnapIndex`) alle `crossings` von `makePlanPdf()` werden auf 0.1 pt gefunden, auch bei `cropOffset: [30, 40]` und `userUnit: 2`; die Linie im Form-XObject und die unter `cm` liegen richtig; eine Seite nur mit Bild (`makeScanPdf`) liefert `segments.length === 0`; eine erzeugte Seite mit 200 000 Linien liefert `tooMany: true` in unter 3 s. `snap`: Ende vor Kreuzung; ausserhalb `radius` → `null`; `extra` wird getroffen; 150 000 Abschnitte: Aufbau unter 1.5 s, 1000 Abfragen unter 100 ms.
- [ ] **Step 2–4:** rot, umsetzen, `bash tests/run.sh planlines`, `snap` grün.
- [ ] **Step 5:** Commit.

### Task 4: Lupe (`js/loupe.js`)

**Files:** Create `js/loupe.js`, `tests/loupe-ui.test.js`; Modify `js/viewer.js`, `css/app.css`.

**Interfaces:**
- Consumes: pdf.js-Seite über den Viewer.
- Produces `viewer.renderRegion(pageId, centre /* PDF-Punkt */, canvas, pixelsPerPoint)` → Promise; zeichnet den Ausschnitt um `centre` scharf in `canvas` (in der aktuellen Drehung der Seite, mit `userUnit`), bricht einen noch laufenden Auftrag für denselben Canvas ab.
- Produces `createLoupe(root, viewer)` → `{ show(pageId, point, client: [x, y], { pointerType, snap /* 'end' | 'cross' | null */ }), hide(), destroy() }`.

Verhalten: Kreis von 132 CSS-Pixeln Durchmesser, Vergrösserung 3× gegenüber der Seite (mindestens 2 Pixel je Punkt). Sofort erscheint der vergrösserte Ausschnitt des schon gezeichneten Seitenbilds, danach ersetzt ihn die scharfe Zeichnung. Fadenkreuz in der Mitte; bei `snap` zusätzlich Quadrat (Ende) oder Kreuz (Kreuzung). Lage: bei `touch` 80 px über dem Finger, liegt sie dort ausserhalb des Fensters, links oder rechts daneben; bei Maus und Stift rechts unterhalb des Zeigers, am Rand gespiegelt. Sie liegt nie unter dem Punkt `client`.

- [ ] **Step 1: Tests** (echte App, `makePlanPdf`): nach `show` bei `touch` überdeckt das Rechteck der Lupe den Berührpunkt nie, für Punkte in allen vier Ecken und der Mitte des Fensters (Telefon 390×844 und Mac); die Mitte des Lupen-Canvas zeigt die Farbe der Linie, wenn `point` auf einer roten Linie liegt, und Weiss 5 pt daneben; nach `hide` ist sie weg; zwei rasche `show` hinterlassen genau eine Lupe.
- [ ] **Step 2–4:** rot, umsetzen, `bash tests/run.sh loupe-ui` und `viewer` grün.
- [ ] **Step 5:** Commit, Freigabe (`tools/release.py`), Commit `sw.js`.

### Task 5: Punktwähler (`js/pointpick.js`)

**Files:** Create `js/pointpick.js`; Test in `tests/measure-ui.test.js` (neu anlegen).

**Interfaces:**
- Consumes: `createLoupe`, `readPlanLines`, `createSnapIndex`, `viewer.transformFor`.
- Produces `createPointPicker({ viewer, loupe, getPdfPage /* (pageId) -> pdf.js-Seite */, isSnapOn /* () -> boolean */ })` →

```js
{ track(pageId, pdfPoint, event, { extra = [], from = null }) -> { point, snap },  // bei jeder Bewegung; zeigt die Lupe
  release() ,                       // Lupe weg
  linesOf(pageId) -> Promise<{ size, tooMany }>,   // liest und merkt sich die Linien der Seite
  destroy() }
```

`track` liefert den eingerasteten Punkt, wenn Einrasten an ist und innerhalb 12 CSS-Pixeln ein Ziel liegt, sonst den rohen Punkt, auf die Seite begrenzt. Mit `event.shiftKey` und `from`: Richtung von `from` in 45°-Schritten (Einrasten entfällt dann). Die Linien einer Seite werden beim ersten `track` im Hintergrund gelesen; bis sie da sind, wird nicht eingerastet. Gemerkt werden höchstens die Linien von drei Seiten.

- [ ] **Step 1: Tests:** nahe einem Ende von `makePlanPdf` liefert `track` genau das Ende (`snap: 'end'`), nahe der Kreuzung die Kreuzung; mit `isSnapOn() === false` den rohen Punkt; auf einer Seite von `makeScanPdf` nie ein Ziel und `linesOf` meldet `size: 0`; Umschalt hält 0°/45°/90°.
- [ ] **Step 2–5:** rot, umsetzen, grün, Commit.

### Task 6: Massstab festlegen (`js/scalesheet.js`, Leiste)

**Files:** Create `js/scalesheet.js`; Modify `index.html`, `css/app.css`, `js/toolbar.js`, `js/main.js`, `js/messages.js`; Test `tests/measure-ui.test.js`.

**Interfaces:**
- Consumes: `parseScale`, `parseLength`, `calibrate`, `scaleLabel`, Aktionen aus Task 2, Punktwähler.
- Produces `createScaleSheet({ dialog, store, viewer, picker, overlay })` → `{ open(pageId, { correct = false }) -> Promise<scale | null>, destroy() }`.
- Werkzeug `measure` in `TOOLS` (Label „Messen und Masse“), Optionen: Art (`kind`: Strecke, Kette, Fläche, Winkel – Kette, Fläche, Winkel bis Schritt 2 ausgeblendet), Massstab-Knopf mit `scaleLabel` der aktuellen Seite oder „Massstab festlegen“, „Massstab korrigieren“ (nur wenn die Seite einen hat), Einrasten an/aus, Farbe, Strichstärke.

Verhalten nach Spec, Abschnitt „Massstab“: Blatt mit Eingabefeld (`1:100`) und Knopf „An einer bekannten Strecke kalibrieren“: Blatt schliesst, zwei Punkte mit dem Punktwähler, danach Feld für die wahre Länge. Ungültige Eingabe: Hinweis im Blatt, es bleibt offen. Der Massstab-Knopf ändert nur, was für neue Masse gilt (`setPageScale`); „korrigieren“ nutzt `correctPageScale`. Auf einer Seite ohne Massstab schlägt das Feld den zuletzt in diesem Dokument gewählten vor. Einrasten-Knopf ist grau mit Titel „Dieser Plan hat keine Linien zum Einrasten“, wenn `linesOf` 0 meldet, und mit „Zu viele Linien zum Einrasten“ bei `tooMany`.

- [ ] **Step 1: Tests:** Eintippen `1:50` setzt `page.scale`, die Leiste zeigt „1:50“; `abc` und `1:0` zeigen den Hinweis und setzen nichts; Kalibrieren an der 200-pt-Kante mit „5 m“ ergibt `≈ 1:70.9 (kalibriert)`; Abbrechen setzt nichts; Rückgängig nimmt den Massstab zurück; Telefon: alle Knöpfe des Blatts ≥ 44 px und im Fenster.
- [ ] **Step 2–5:** rot, umsetzen, grün, Commit, Freigabe.

### Task 7: Strecke am Bildschirm (`js/tools/measure.js`)

**Files:** Create `js/tools/measure.js`; Modify `js/overlay.js`, `js/main.js`, `js/toolbar.js`, `css/app.css`; Test `tests/measure-ui.test.js`.

**Interfaces:**
- Consumes: `measureGeometry`, Punktwähler, Blatt Massstab, `planFactor`.
- Produces `createMeasureTool({ viewer, store, overlay, picker, scaleSheet })` → `{ options, setOption(key, value), commit(), destroy() }`; Zeichner für `measure` (zeichnet `strokes` als Pfade, `labels` als `<text>` mit Zeichen einzeln gesetzt wie `drawText`, `bounds`/`hit` um die Geometrie).
- `overlay.registerDrawer` bekommt für `handles`: `of(el)` darf beliebig viele Punkte liefern, `move(el, i, point)`; neu `pick: true` → beim Ziehen eines Griffs läuft der Punkt durch den Punktwähler (Lupe, Einrasten). Der dritte Griff der Strecke (Mitte der Masslinie) ändert `offset`.

Verhalten: Maus: Klick setzt Punkt 1, Bewegung zeigt Vorschau mit laufendem Wert, Klick setzt Punkt 2. Finger: Auflegen–Zielen–Loslassen setzt je einen Punkt. Fehlt der Massstab der Seite, öffnet der erste Punkt das Blatt; erst danach wird gesetzt. Zwei Punkte näher als 2 CSS-Pixel: kein Mass. Neues Mass: `scale` der Seite, `unit`/`decimals` wie zuletzt gewählt, `width` und `size` mal `planFactor`. `Escape` und Werkzeugwechsel verwerfen ein angefangenes Mass. Eingerastet wird auch an den Punkten der schon vorhandenen Masse derselben Seite (`extra` des Punktwählers), nicht an anderen Elementen. Gewähltes Mass zeigt in der Leiste: Einheit, Stellen, Massstab dieses Masses (öffnet das Blatt für dieses eine Mass), Farbe, Stärke, Schriftgrösse (`EDITABLE` in `main.js`).

- [ ] **Step 1: Tests:** zwei Klicks auf die Enden der 200-pt-Kante bei 1:100 ergeben ein Element mit `points` genau auf den Enden (eingerastet) und der Beschriftung „7.06 m“; dasselbe mit Finger am Telefon; ohne Massstab öffnet sich zuerst das Blatt, und ohne Festlegen entsteht nichts; Fixture `makePlanPdf({ userUnit: 2, cropOffset: [30, 40] })` zeigt „14.11 m“; Seite um 90° gedreht: Wert gleich, Zahl nicht auf dem Kopf (Winkel des `<text>` am Bildschirm in (−90°, 90°]); Einheit auf `cm` umgestellt zeigt „705.6 cm“; Griff ziehen rastet ein und ändert den Wert; Mitte ziehen ändert nur `offset`; Massstab der Seite auf 1:20 umgestellt lässt das Mass bei „7.06 m“, ein neues daneben zeigt „1.41 m“ und das alte „7.06 m (1:100)“; „korrigieren“ auf 1:50 ändert nur Masse mit dem alten Massstab der Seite; Rückgängig je Schritt.
- [ ] **Step 2–5:** rot, umsetzen, `measure-ui`, `overlay`, `ui`, `shapes-ui` grün, Commit, Freigabe.

### Task 8: Strecke in der Datei (`js/export/measure.js`, Wiederöffnen)

**Files:** Create `js/export/measure.js`, `tests/export-measure.test.js`; Modify `js/export/index.js`, `js/export/roundtrip.js`, `js/export/elements.js` (nur Registrierung/Import), `tests/roundtrip-ui.test.js`, `tests/e2e.test.js`.

**Interfaces:**
- Consumes: `measureGeometry`, `registerRenderer`, `fonts.helv`, Renderer-Vertrag aus `js/export/elements.js`. `ctx` bekommt `userUnit` und `pageScale` der Seite des Elements (in `writeElements` ergänzen).
- Produces: Renderer für `measure`. Strecke: `subtype: 'Line'`, `extra` mit `L`, `IT: 'LineDimension'`, `LE: ['Slash', 'Slash']`, `LL`/`LLE`/`LLO` bei `offset ≠ 0`, `Cap: true`, `Contents` (angezeigter Text), `C`, `BS`, `Measure`:

```
/Measure << /Type /Measure /Subtype /RL /R (1 mm = 100 mm)
  /X [ << /Type /NumberFormat /U (m) /C <Faktor mm→Einheit je Punkt, siehe unten> /D <10^decimals> /F /D /RD (.) /RT () >> ]
  /D [ wie X ] /A [ << … /U (m²) … >> ] >>
```
  `/X[0]/C` ist wahre Länge in der gewählten Einheit je Punkt des Benutzerraums: `userUnit × 25.4/72 × ratio / UNITS[unit]`; `/A[0]/C` rechnet das Quadrat der Längeneinheit nicht neu um (1).
- `roundtrip.js`: Daten-`VERSION` 2, wenn mindestens ein `measure` oder ein `page.scale` geschrieben wird, sonst weiter 1. Gelesen werden 1 und 2. Neu in den Daten: `scales: [{ page, scale }]` und je Mass `mark: '<Rect gerundet auf 0.01>|<Contents>'`. `takeElements` liefert zusätzlich `scales`; ein Mass, dessen Anmerkung nicht mehr zu `mark` passt, bleibt in der Datei und wird nicht zum Element. Der Aufrufer in `main.js` setzt `page.scale` aus `scales`.
- Mit „Endgültig einbetten“: Masse in den Seiteninhalt; `scales` werden trotzdem geschrieben (Daten dann ohne Elemente).

- [ ] **Step 1: Tests:** exportierte Strecke ist `/Line` mit `/IT /LineDimension`, `/Contents` „7.06 m“, `/Measure /R` „1 mm = 100 mm“, und `/X[0]/C × Länge in Punkten` ergibt 7.06 auf 0.005; `/Rect` umschliesst Striche und Zahl (Seite gezeichnet mit `renderPage`, keine Tinte ausserhalb); pdf.js liest „7.06 m“ als Text aus der eingebetteten Fassung; gedrehte Seite und `userUnit: 2` wie in Task 7; kalibrierter Massstab schreibt `/R` mit vier gültigen Stellen. Wiederöffnen in der App: gleiches Element, `page.scale` wieder da, Wert gleich, weiter änderbar. **Ältere Fassung:** eine Kopie der Leseregel „nur `v === 1`“ im Test liest aus einer Datei mit Mass `null`, und die Anmerkung steht noch in der Datei. **Fremd geändert:** `/Rect` der Anmerkung mit pdf-lib um 5 pt verschoben → `takeElements` liefert das Mass nicht, die Anmerkung bleibt, die übrigen Elemente kommen. Datei ohne Masse trägt weiter `v: 1`. `e2e`: ein Mass auf Seite 1 im Gesamtdurchlauf (Aussehen App gegen Datei wie die übrigen Elemente).
- [ ] **Step 2–4:** rot, umsetzen, `export-measure`, `roundtrip-ui`, `export`, `e2e` grün, dann `bash tests/run.sh` (alle) und `python3 tests/offline.py`.
- [ ] **Step 5:** Commit, Freigabe. **Halt:** Der Auftraggeber probiert Schritt 1 aus (Zustimmung zum Hochladen von `stufe-2` einholen) und prüft eine Testdatei in PDFgear und Vorschau.

---

## Schritt 2: Kettenmass, Fläche, Winkel

Jeder Task: Tests zuerst (`measure-ui`, `export-measure`), dann Werkzeug und Renderer, dann alle Tests, Commit, Freigabe. Die Geometrie steht seit Task 1; hier kommen Bedienung und Datei dazu. Die drei Arten werden in der Leiste eingeblendet.

### Task 9: Kettenmass

**Files:** Modify `js/tools/measure.js`, `js/export/measure.js`, `js/toolbar.js`.

- Bedienung: Punkte nacheinander wie bei der Strecke; beendet mit Doppeltipp/Doppelklick auf den letzten Punkt, Knopf „Fertig“ in der Leiste oder `Enter`; mindestens drei Punkte, sonst entsteht eine Strecke. Option „Gesamtmass“ (`total`). Griffe an allen Punkten und einer für `offset`.
- Datei: `subtype: 'PolyLine'`, `IT: 'PolyLineDimension'`, `Vertices` = Fusspunkte (`chainFeet`), `Contents` = Abschnitte mit „ + “ verbunden, mit `total` gefolgt von „ = 4.25 m“, `Measure` wie Task 8.
- Tests: vier Punkte (einer neben der Geraden) geben drei Zahlen, deren Summe dem Gesamtmass entspricht; der Punkt neben der Geraden zählt mit seinem Fusspunkt; Reihenfolge der Tipps egal; zwei Punkte und „Fertig“ ergeben eine Strecke; Datei wie beschrieben, Wiederöffnen gleich.

### Task 10: Fläche mit Umfang

**Files:** wie Task 9.

- Bedienung: Ecken nacheinander; schliesst durch Tipp auf die erste Ecke (rastet dort ein), „Fertig“ oder `Enter`; weniger als drei Ecken: nichts. Kreuzt sich der Umriss, bleibt das Mass offen und die Leiste meldet „Der Umriss kreuzt sich“ (`messages.js`); „Fertig“ ist so lange grau. Dasselbe beim Ziehen eines Griffs: der Griff springt zurück. Option „Umfang“ (`perimeter`). Der Umriss ist gestrichelt (2 × Strichstärke an, 2 × aus), die Fläche nicht gefüllt.
- Datei: `subtype: 'Polygon'`, `IT: 'PolygonDimension'`, `Vertices`, `Contents` „12.40 m²“ (mit Umfang „12.40 m², U 14.20 m“), `Measure` mit `/A`.
- Tests: Quadrat 200×200 pt bei 1:100 zeigt „49.78 m²“, mit Umfang „U 28.22 m“; L-Form stimmt; Umlaufsinn egal; sich kreuzender Umriss wird nicht erzeugt und meldet es; Zahl liegt innerhalb der Fläche auch bei der L-Form; Datei und Wiederöffnen.

### Task 11: Winkel

**Files:** wie Task 9.

- Bedienung: drei Punkte (Schenkel, Scheitel, Schenkel). Bogen mit Radius `min(Schenkellängen) × 0.4`, höchstens `4 × size`; Zahl aussen am Bogen, waagrecht zur Ansicht. Kein Massstab nötig: das Blatt öffnet sich nicht.
- Datei: `subtype: 'PolyLine'` ohne `IT` und ohne `Measure`, `Vertices` = die drei Punkte, `Contents` „37.5°“.
- Tests: 90°, 45°, 180° (gestreckt) und ein stumpfer Winkel; nie über 180°; Seite ohne Massstab geht; gedrehte Seite: Wert gleich; Datei und Wiederöffnen.

### Task 12: Abnahme

**Files:** Create `docs/abnahme-stufe-2-vermassung.md`; Modify `tests/view.html`/Fixtures-Seite (Plan-Fixture zum Herunterladen), `docs/abnahme-stufe-1.md` (Testzahl).

- [ ] Rechenprobe aus der Spec als eigener Test in `measure-ui`: 1:1, 1:20, 1:100, kalibriert; je gerade, gedreht, `userUnit: 2`, versetzte CropBox.
- [ ] `bash tests/run.sh` und `python3 tests/offline.py` grün, Ausgabe gelesen.
- [ ] Abnahmeliste für den Auftraggeber in einfachen Worten: was am iPhone, iPad und Mac auszuprobieren ist, Testdatei für PDFgear, Acrobat/Vorschau, und der Safari-Lauf der Testseite. Offen Gefundenes ehrlich aufführen.
- [ ] Commit, Freigabe.

## Dem Bauenden überlassen

Innere Aufteilung der Dateien, Namen privater Funktionen, Grösse der Rasterzellen, genaue Pixelmasse von Lupe und Endstrichen, ob die Linien im Hauptfaden oder in Häppchen gelesen werden (solange Review Focus 4 hält).
