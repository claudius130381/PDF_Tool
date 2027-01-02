# Übergabe

Stand: 2027-01-02. Diese Datei wird nach jedem abgeschlossenen Arbeitsschritt nachgeführt.

## Wo wir stehen

- **Stufe 1** ist fertig, abgenommen und auf `main` und `stufe-1` (gleich). Die Website läuft von `stufe-1`.
- **Stufe 2, erster Teil: Vermassung.** Entwurf und Bauplan sind freigegeben. Gebaut wird auf dem Zweig `stufe-2` (Hochladen auf `stufe-2` nach jedem fertig geprüften Paket ist vom Auftraggeber erlaubt, Ja vom 2027-01-02; nur dorthin).
- Bauweise: «mit Prüfern» (superpowers:subagent-driven-development). Je Paket ein Bearbeiter, danach ein unabhängiger Prüfer. Nach Paket 8 (Ende Schritt 1) anhalten.

## Dateien

- Entwurf: `docs/superpowers/specs/2027-01-02-vermassung-design.md`
- Bauplan: `docs/superpowers/plans/2027-01-02-vermassung.md` (12 Pakete; Schritt 1 = Pakete 1–8, Schritt 2 = 9–12)
- Abnahme Stufe 1 mit Testzahl: `docs/abnahme-stufe-1.md`

## Erledigt

- Vorprüfung des Bauplans auf Widersprüche (Entscheide unten).
- **Paket 1 (Rechnen, `js/measure.js`, `tests/measure.test.js`)**: gebaut, geprüft, eine Korrekturrunde, vom Prüfer freigegeben. Commits `44c1840`, `f87bb1f`, `381dcf2`, `1437c67`. Gemeldet: alle Tests 678 bestanden, `tests/offline.py` 19 bestanden.

- **Paket 2 (Massstab der Seite im Modell, `userUnit` in der Ansicht)**: gebaut, geprüft, ohne Nacharbeit freigegeben. Commits `2b22513`, `065d815`. Das alte `makePlanPdf` (A1, 2000 Linien) heisst neu `makeLargePlanPdf`; das neue `makePlanPdf` liefert `{ bytes, ends, crossings }`.
- Tests laufen auch ausserhalb des Mac: `CHROME_BIN=<Browser> CHROME_FLAGS=--no-sandbox bash tests/run.sh` (ebenso `python3 tests/offline.py`). Commits `8e0d4b0`, und der für `tools/chrome.py`.
- **Paket 3 (Linien des Plans und Einrasten, `js/planlines.js`, `js/snap.js`)**: gebaut, geprüft, freigegeben. Commits `0c01af9` bis `796497b`. `readPlanLines(pdfPage)` liefert `{ segments, tooMany }` (bei `tooMany` ist `segments` leer, Grenze 150 000); `createSnapIndex(segments)` liefert `{ nearest(p, radius, extra), size }`. Anmerkungen zählen nicht als Planlinien; gefüllte Flächen zählen mit ihren Kanten; Kurven nur mit ihren Enden.
- **Paket 4 (Lupe, `js/loupe.js`, `viewer.renderRegion`)**: gebaut, geprüft, freigegeben; dazu die Korrektur aus Paket 3 (`s` nach geschlossenem Teilpfad). Commits `2237701` bis `86d4fb8`. `createLoupe(root, viewer)` liefert `show` / `hide` / `destroy`; `viewer.renderRegion(pageId, centre, canvas, pixelsPerPoint)`. Die Lupe ist noch nicht in die App eingebunden (kommt mit Paket 5/7).
- **Paket 5 (Punktwähler, `js/pointpick.js`)**: gebaut, geprüft, eine Korrekturrunde (Enden genau auf dem Blattrand), freigegeben; dazu der Wettlauf im Test `pages-ui` und die Lage der Lupe in schmalen Fenstern. Commits `bea18f7` bis `5410ab7`. `createPointPicker({ viewer, loupe, getPdfPage, isSnapOn })` liefert `track / release / linesOf / destroy`. Noch nicht in die App eingebunden (kommt mit Paket 7). Vor dem Lesen der Linien und auf Scans wird an eigenen Messpunkten eingerastet, nicht an Planlinien.
- **Paket 6 (Massstab festlegen, `js/scalesheet.js`, Leiste)**: gebaut, geprüft, eine Korrekturrunde (Punkte beim Kalibrieren gelten nur auf der Seite des Blatts), freigegeben. Commits `df77fd9` bis `73227c8`. `createScaleSheet({ dialog, bar, store, viewer, picker, overlay })` liefert `open(pageId, { correct })`, `cancel()`, `destroy()`. Neu `overlay.capture(handlers)`: holt die Gesten vorübergehend, gibt eine Funktion zum Freigeben zurück. Leiste: Werkzeug `measure` mit Strecke (Kette, Fläche, Winkel ausgeblendet), Massstab, «Korrigieren», Einrasten, Farbe (Vorgabe Rot), Stärke 1/2 pt. `parseScale` nimmt auch das Komma (`1:2,5`).
- **Paket 7 (Strecke am Bildschirm, `js/tools/measure.js`)**: gebaut, geprüft, freigegeben. Commits `03dcf25` bis `6cd001a`. `createMeasureTool({ viewer, store, overlay, picker, scaleSheet, onNotice, onValue, onChange, afterSheet })` liefert `{ options, setOption, isSnapOn, remember, commit, destroy }`; `drawMeasure` zeichnet nur `measureGeometry`, am Bildschirm mit runden Enden und Verbindungen. `overlay`: Griffe für beliebig viele Punkte, `handles.pick` ist eine Funktion des Zeichners, `onHover`. `scaleSheet.open(pageId, { measureId })` setzt den Massstab eines einzelnen Masses. Im Werkzeug «Messen» beginnt ein Tipp immer ein neues Mass; gewählt wird mit der Hand. Die Lupe zeichnet eigene Masse nicht mit (geprüft, stört nicht).
- **Paket 8 (Strecke in der Datei, `js/export/measure.js`, Wiederöffnen)**: gebaut, geprüft, freigegeben; dazu zwei Kleinigkeiten aus Paket 7 (Zwischenstand weist kaputte Strecken ab; Lupe weg, wenn die Seite unter dem Zeiger gelöscht wird). Commits `013cfb8` bis `b478c65`. Die Strecke steht als `/Line` mit `/IT /LineDimension`, `/Measure`, `/Contents` und `/AP /N` in der Datei; `/Measure /D[0]/C` ist 1 (nach ISO 32000 richtig, geprüft). Fassung 2 der eigenen Daten, sobald ein Mass oder Massstab vorkommt, sonst weiter 1; `takeElements` liefert `{ bytes, elements, scales }`. Eine ältere Fassung der App lässt die Masse als fremde Anmerkungen stehen.
- **Schritt 1 (Pakete 1–8) ist damit fertig.** Stand in der Cloud: 786 von 790 Tests, `tests/offline.py` 19 von 19.

## Bekannte Grenzen (Einrasten)

- Linien in ausgeblendeten Ebenen des PDF zählen mit: man kann an Linien einrasten, die nicht zu sehen sind.
- Liegen mehr als 96 Abschnitte im Fangkreis (dichte Schraffur), kann eine entferntere Kreuzung fehlen; Enden sind nicht betroffen.
- Ein Ziel ausserhalb des Blatts wird verworfen: Ein Linienende knapp neben dem Blattrand kann ein nahes Ende oder eine Kreuzung auf dem Blatt verdecken (nur in einem Streifen am Rand).
- Ist das Fenster schmaler als etwa 296 px, liegt die Lupe am oberen Rand unter dem Finger.

## Bekannt in der Cloud-Umgebung (Linux)

Vier Tests schlagen dort schon auf dem Stand vor Paket 2 fehl, vermutlich wegen anderer Schriften: `export-text` «Akzent auf Ü» und «Akzent auf É», `shapes-ui` «Häkchen und Bemerkung neben einer Linie», `e2e` «Gesamtdurchlauf Telefon». Stand nach Paket 8 dort: 786 von 790. Im `e2e` «Telefon» bricht der Lauf dort am bekannten Fehler ab, bevor das Wiederöffnen mit Mass drankommt: auf dem Mac ganz durchlaufen lassen. Auf dem Mac nachprüfen (erwartet: alle bestanden). Der frühere Hänger in `pages-ui` (Wettlauf im Test) ist behoben.

## Offen

- **Halt für den Auftraggeber** (Schritt 1 ausprobieren). Danach Pakete 9–12.
- Vorarbeit für Paket 9, aus der Prüfung von Paket 8 (alle «kann»):
  - `js/export/roundtrip.js`: `mark` vergleicht gerundete Zeichenketten. Speichert ein anderes Programm die Datei nur neu und schreibt `/Rect` mit 3 Nachkommastellen, gilt ein unverändertes Mass als fremd. Besser mit Toleranz vergleichen (etwa 0.02 pt je Wert).
  - `js/export/roundtrip.js`: Erkannt werden nur geänderte `/Rect` und `/Contents`. Ändert ein anderes Programm nur Farbe (`/C`) oder `/L`, geht diese Änderung beim Öffnen stillschweigend verloren. `/L` und `/C` in den Vergleich aufnehmen.
  - `js/export/measure.js`: `/D` bei 0 Stellen und fehlendes `/FD true` (ein Programm, das die Zahl neu bildet, zeigt «7.1 m» statt «7.10 m»).
  - `js/export/measure.js`: Vorzeichen von `/LL` (jetzt `-offset` nach Wortlaut der ISO). Andere Programme zeichnen positives `/LL` womöglich auf die andere Seite. Zeigt sich erst, wenn ein Programm das Mass neu zeichnet: bei der Probe ein versetztes Mass in PDFgear/Vorschau anfassen.
- Gesamtprüfung über den ganzen Zweig am Schluss.

## Nächster Schritt

Auf die Rückmeldung des Auftraggebers zu Schritt 1 warten. Dann die Vorarbeit oben und Paket 9 (Kettenmass) nach Bauplan.

## Entscheide des Bauleiters (gelten für die folgenden Pakete)

- `js/measure.js` ist «rein» im Sinn von: kein DOM, kein Dokument. Es darf `layoutText`/`charWidth` aus `js/export/pdfops.js` einbinden.
- Paket 2: im Test die wirklichen Funktionsnamen aus `js/draftformat.js` verwenden.
- Paket 6 legt den Eintrag «measure» in der Leiste samt Optionen an; `main.js` gibt ihm bis Paket 7 ein kleines Objekt `{ options, setOption }`.
- Paket 8: `takeElements` liefert auch dann `{ bytes, elements: [], scales }`, wenn nur Massstäbe in der Datei stehen.
- Paket 8: der Renderer zeichnet mit runden Linienverbindungen (`1 j`), damit nichts über `bounds` hinausragt.
- Die Schrift der Datei kann «≈» nicht schreiben: Im Mass steht bei abweichendem kalibriertem Massstab `(~1:98.7)`; `scaleLabel` (Leiste) behält «≈».
- Abweichender Massstab steht hinter jeder Zahl eines Masses (jeder Kettenabschnitt, Umfang). Das Gesamtmass der Kette liegt auf einer zweiten Masslinie weiter aussen.
- `measureGeometry` liefert bei zu wenigen Punkten leere Striche und `bounds` `[0, 0, 0, 0]`: Wer Grenzen zusammenfasst, überspringt leere Ergebnisse. Ohne gültigen Massstab, ohne Richtung (erste zwei Kettenpunkte gleich) gibt es keine Zahl.
- Paket 6: `isPage` in `js/draftformat.js` prüft `scale` als wahlweise `{ ratio: Zahl > 0, calibrated: boolean }`; ein kaputter Massstab im Entwurf wird weggelassen. Das Blatt prüft die Eingabe, bevor es `setPageScale` aufruft.
- Paket 5: Beim Einbinden werden nur Abschnitte im Blattbereich (mit etwas Rand) ins Suchraster gegeben; ein Abschnitt weit ausserhalb macht das Raster sonst grob und langsam.
- Paket 7: Die Lupe zeigt nur den Plan, nicht die Elemente der App. Beim Ziehen eines Griffs und beim Einrasten an einem gesetzten Mass prüfen, ob das stört; wenn ja, die eigenen Masse in der Lupe mitzeichnen.
- Paket 7: Der Punktwähler merkt sich Linien je `pageId`. Wird ein anderes PDF geöffnet, legt `main.js` ihn neu an (`destroy`), sonst gelten die Linien des alten Plans.
- Tests lösen nie einen blockierenden Dialog aus (`confirm`, `alert`, `prompt`): im Fenster der App ersetzen.
- Zeitgrenzen in Tests (Paket 3) können je nach Rechner schwanken: auf Wackeln achten.

## Bauweise

Je Paket: ein Bearbeiter (Unteragent) baut nach Bauplan, Tests zuerst, und committet; ein unabhängiger Prüfer (Unteragent) prüft den Unterschied gegen Bauplan und Entwurf; Befunde gehen an den Bearbeiter zurück, danach Nachprüfung. Erst dann das nächste Paket. Nie zwei Bearbeiter gleichzeitig.

Prüfen, bevor gebaut wird: Gibt es in der Umgebung einen Chrome für `bash tests/run.sh`? Ohne ihn lässt sich nichts testen; dann anhalten und den Auftraggeber fragen.

## Regeln, die gelten

- Hochladen: `stufe-2` und `main` nur mit ausdrücklichem Ja des Auftraggebers. Für `stufe-1` gilt die Dauererlaubnis nach abgenommenen Schritten.
- Nichts verlässt das Gerät, keine neue Bibliothek ohne Rückfrage, kein Passwort oder Token eingeben.
- Öffentliches Repository: keine Namen, E-Mail-Adressen, lokalen Pfade oder echten PDFs des Auftraggebers in Dateien.
- Freigabe-Regel nach Änderungen an Programmdateien: committen, `python3 tools/release.py`, `sw.js` committen.
- Sprache mit dem Auftraggeber: Deutsch, Schweizer Schreibweise, einfache Worte.

## Offene Fragen an den Auftraggeber

- Schritt 1 ausprobieren: Massstab eintippen und kalibrieren, Strecke messen (Lupe, Einrasten), speichern, wieder öffnen; die gespeicherte Datei in PDFgear und Vorschau ansehen und dort ein Mass mit Versatz verschieben (liegt die Masslinie danach auf der richtigen Seite?).
- Alle Tests auf dem Mac laufen lassen (erwartet: 790 bestanden).
- Vorgabefarbe der Masse ist Rot, Strichstärken 1 und 2 pt (Wahl des Bearbeiters, der Entwurf sagt dazu nichts): recht so?

- Safari-Lauf der Testseite (die Website zeigt Stufe 1; erwartet: «ALLE BESTANDEN: 655, davon 7 hier nicht ausführbar»).
- «Čapek Łukasz Őri» in PDFgear und Vorschau ansehen.
- Wolke «mit Pfeil» und Unterschrift «Aus Foto» mit echtem Foto ausprobieren.
