# PDF-Werkzeug (Web-App) – Design

Stand: 2027-01-01 · Status: vom Auftraggeber freigegeben (2027-01-01)

## Absicht

Ein eigenes Werkzeug zum **Ausfüllen und Kommentieren** von PDFs, als Ersatz
für die dafür genutzten Teile von PDFgear. Nur für den persönlichen Gebrauch
des Auftraggebers, auf Mac, iPhone und iPad. Typische Dokumente: Formulare
(Behörden, Verträge, Crew-Listen) sowie Pläne und Zeichnungen, auf denen
Änderungen mit Wolken markiert und beschriftet werden.

Es wird nichts aus PDFgear übernommen oder dekompiliert; PDFgear dient nur
als Vorbild für den Funktionsumfang.

## Ziele

Vom Auftraggeber genannt:

1. PDF-Formulare ausfüllen (Textfelder, Datumsfelder, Unterschriftsfelder).
2. Bemerkungen ins PDF einfügen.
3. Änderungswolken einfügen und beschriften.
4. Leuchtstift-Markierungen.
5. Fotos einfügen, in wählbarer Qualität.
6. Läuft auf allen Geräten, ausdrücklich auch auf dem iPhone.
7. „Was sonst noch möglich ist“ – siehe unten, als Vorschlag.

Vorschlag des Entwerfers (nicht vom Auftraggeber bestätigt):

- Freier Text an beliebiger Stelle, für PDFs ohne echte Formularfelder
  (eingescannte Formulare).
- Ankreuzfelder, Auswahlfelder und Optionsfelder in Formularen.
- „Heute“-Knopf, der das aktuelle Datum einsetzt (Format TT.MM.JJJJ).
- Seiten drehen, löschen, umsortieren; mehrere PDFs zusammenfügen.
- Weitere Zeichenwerkzeuge: Pfeil, Rechteck, Freihandlinie.
- Rückgängig / Wiederholen.

Nachtrag des Auftraggebers: Die Liste ist nicht abschliessend. Erwartet wird
auf Dauer ein **Funktionsumfang wie Adobe Acrobat oder PDFgear**. Das wird
in Ausbaustufen erreicht (siehe „Ausbaustufen“); die oben genannten Punkte
bilden Stufe 1 und haben Vorrang.

## Ausbaustufen

Der Umfang ist vom Auftraggeber am 2027-01-01 aus einer Vorschlagsliste
ausgewählt worden. Die Einteilung in Stufen ist ein Vorschlag des Entwerfers.
Jede Stufe bekommt vor dem Bau ihr eigenes kurzes Design und ihren eigenen
Plan; dieses Dokument beschreibt nur Stufe 1 im Detail.

**Stufe 1 – Ausfüllen und Kommentieren** (dieses Dokument):

- Formularfelder ausfüllen, freier Text überall, Datum per Klick,
  Häkchen und Kreuze setzen, Unterschrift und Kürzel.
- Fotos mit Qualitätswahl.
- Leuchtstift, Unterstreichen, Durchstreichen, Bemerkungen.
- Änderungswolke mit Beschriftung.
- Pfeil, Rechteck, Kreis/Oval, Freihand.
- Seiten drehen, löschen, sortieren; PDFs zusammenfügen.
- Endgültig einbetten.

**Stufe 2 – Pläne, Verwalten, Aufbereiten:**

- Messen auf Plänen (Strecke, Fläche, einstellbarer Massstab) und
  **Masse einzeichnen**: Masslinie mit Endstrichen und Masszahl, die im PDF
  stehen bleibt.
- Liste aller Anmerkungen; Anmerkungen aus früheren Sitzungen und aus
  anderen Programmen bearbeiten.
- Teilen und Seiten herausziehen, Seiten zuschneiden.
- Im Dokument suchen, Lesezeichen anzeigen.
- Bilder → PDF, PDF → Bilder, Drucken.
- Komprimieren, Seitenzahlen, Kopf- und Fusszeile, Wasserzeichen.
- Passwortschutz setzen und (mit bekanntem Passwort) entfernen.
- Schwärzen: der Bereich wird wirklich entfernt, nicht nur überdeckt (die
  betroffene Seite wird dazu als Bild neu aufgebaut).

**Stufe 3 – Schwergewichte:**

- OCR (Texterkennung) für Scans. Läuft auf dem Gerät, ist auf dem iPhone
  langsam und braucht einmalig einen grösseren Download für Sprachdaten.
- Zwei PDF-Fassungen vergleichen.
- KI-Fragen an das Dokument: ausdrücklich einzuschaltende Option, weil der
  Text dafür das Gerät verlässt und ein eigener Zugang zu einem KI-Dienst
  nötig ist. Einzige Ausnahme vom Anti-Ziel „kein PDF verlässt das Gerät“.

**Vom Auftraggeber abgewählt** (wird nicht gebaut): eigene Formularfelder
anlegen, Stempel, vorhandenen Text ändern, PDF → Word/Text, PDF → Excel.

**Im Browser nicht realistisch:** originalgetreues Konvertieren von und nach
Office, zertifikatsbasierte digitale Signaturen, XFA-Formulare,
PDF/A-Prüfung.

## Nicht-Ziele von Stufe 1

- Alles aus Stufe 2 und 3.
- Konten, Cloud-Ablage, Zusammenarbeit mit anderen (in keiner Stufe).
- Passwortgeschützte PDFs und XFA-Formulare: Die App meldet verständlich,
  dass sie das (noch) nicht kann.

Stufe 1 muss so gebaut sein, dass die späteren Stufen als weitere Werkzeuge
dazukommen, ohne das Grundgerüst umzubauen (siehe „Ein Modell in der Mitte“).

## Anti-Ziele

- **Kein PDF verlässt das Gerät.** Alles wird im Browser verarbeitet; es gibt
  keinen Server, der Dokumente sieht. Keine Analyse- oder Tracking-Dienste.
- **Keine Markierungen, die nur in dieser App sichtbar sind.** Was gespeichert
  wird, muss in Vorschau (Mac), Adobe Reader und PDFgear gleich aussehen.
- **Das Original wird nie stillschweigend überschrieben.** Gespeichert wird
  als neue Datei (Vorschlag: `<Name>-bearbeitet.pdf`).
- Auf dem iPhone darf es sich nicht wie eine verkleinerte Desktop-Seite
  anfühlen: Werkzeuge müssen mit dem Daumen erreichbar und mit dem Finger
  bedienbar sein.

## Randbedingungen

- Auf dem Mac des Auftraggebers ist kein Node.js und kein Xcode installiert.
  Die App soll deshalb **ohne Build-Schritt** auskommen: reines HTML, CSS und
  JavaScript (ES-Module), Bibliotheken als Dateien im Projekt abgelegt.
  Python 3 ist für einen lokalen Testserver vorhanden.
- Damit das iPhone die App erreicht, muss sie unter einer https-Adresse
  liegen (GitHub Pages, siehe „Geklärt“). Danach lässt sie sich zum Home-Bildschirm
  hinzufügen und funktioniert offline.
- Zielbrowser: Safari (iPhone, iPad, Mac) und Chrome (Mac), jeweils aktuell.
- Oberfläche auf Deutsch.

## Ansätze

1. **Eigene Mac-App (Swift, PDFKit).** Beste Formular-Unterstützung, aber nur
   Mac.
2. **Web-App im Browser.** Läuft überall ohne Installation; schwächer bei
   komplizierten Formularen, Öffnen/Speichern etwas umständlicher.
3. **App für Mac und iPad/iPhone (Swift).** Wie 1 plus Stift, braucht aber
   Xcode und deutlich mehr Arbeit.

**Gewählt: 2**, vom Auftraggeber, weil das iPhone dazugehören muss. Die
Schwäche bei Formularen ist ihm bekannt und akzeptiert.

## Wie es sich anfühlt

Start: eine leere Seite mit „PDF öffnen“ (Dateiauswahl; auf dem Mac auch per
Ziehen und Ablegen). Danach:

```
Mac / iPad                               iPhone
┌──────────────────────────────────┐    ┌──────────────────┐
│ Öffnen  Speichern   ↶ ↷   Seiten │    │ ☰  Datei.pdf  ↶ ⤓│
├──────────────────────────────────┤    ├──────────────────┤
│ ✋ T  🖍  💬  ☁  ✍  📷  ➚ ▭ ✎   │    │                  │
├──────┬───────────────────────────┤    │   PDF-Seite      │
│ Sei- │                           │    │   (Zoom mit      │
│ ten- │      PDF-Seite            │    │    zwei Fingern) │
│ leis-│                           │    │                  │
│ te   │                           │    ├──────────────────┤
└──────┴───────────────────────────┘    │ ✋ T 🖍 💬 ☁ ✍ 📷 │
                                        └──────────────────┘
```

Werkzeuge:

- **Hand** (Standard): scrollen, zoomen, Formularfelder antippen und
  ausfüllen, vorhandene eigene Elemente auswählen, verschieben, in der Grösse
  ändern, löschen.
- **Text (T):** tippen, Textfeld erscheint, schreiben. Schriftgrösse und
  Farbe wählbar. Ein „Heute“-Knopf setzt das Datum ein.
- **Leuchtstift:** über Text streichen markiert den Text. Wo kein
  auswählbarer Text vorhanden ist (Scan, Zeichnung), wird ein
  halbtransparenter Balken gezogen. Farben: Gelb, Grün, Rosa, Blau.
- **Bemerkung:** tippen setzt ein Notizsymbol; der Text steht in einer
  Sprechblase und ist in jedem PDF-Programm als Kommentar lesbar.
- **Änderungswolke:** ein Rechteck aufziehen, es wird mit Wolkenrand
  gezeichnet (Standard: Rot). Direkt danach fragt die App nach der
  Beschriftung; diese steht als Text neben der Wolke und lässt sich
  verschieben.
- **Unterschrift:** beim ersten Mal mit Finger, Stift oder Maus zeichnen;
  sie wird auf dem Gerät gemerkt (mehrere möglich, z. B. Unterschrift und
  Kürzel). Danach: antippen, platzieren, Grösse anpassen. Tippt man auf ein
  Unterschriftsfeld im Formular, wird sie dort passend eingesetzt.
- **Foto:** aus der Mediathek wählen (auch viele auf einmal) oder
  (iPhone/iPad) direkt aufnehmen. Dann Qualitätswahl für alle gewählten
  Fotos, mit Anzeige der ungefähren Gesamtgrösse: Klein (längste Seite
  1000 px), Mittel (2000 px), Original. Zwei Arten einzufügen:
  - **Auf die aktuelle Seite:** ein einzelnes Foto, verschiebbar und
    skalierbar (z. B. Passfoto oder Beleg auf einem Formular).
  - **Als Fotoseiten:** neue Seiten (A4) hinter der aktuellen, mit Raster
    1, 2, 4 oder 6 Fotos pro Seite. Jedes Foto wird eingepasst, nicht
    beschnitten, und hat darunter eine Zeile für eine Bildunterschrift
    (leer lassen erlaubt). Die Reihenfolge lässt sich vor dem Einfügen per
    Ziehen ändern; einzelne Fotos lassen sich wieder entfernen.
  Die Fotos werden nacheinander verkleinert, nie alle gleichzeitig, damit
  das iPhone bei 20 bis 50 Bildern nicht den Speicher sprengt; ein
  Fortschrittsbalken zeigt den Stand.
- **Pfeil, Rechteck, Kreis/Oval, Freihand:** einfache Zeichenelemente,
  Farbe und Strichstärke wählbar.
- **Unterstreichen, Durchstreichen:** wie der Leuchtstift, über Text
  streichen.
- **Häkchen und Kreuz:** antippen setzt ein ✓ oder ✗, für Formulare ohne
  echte Ankreuzfelder.
- **Seiten:** Übersicht mit Miniaturen; drehen, löschen, per Ziehen
  umsortieren, weiteres PDF anhängen.

Speichern: Auf dem Mac in Chrome über den Speichern-Dialog; in Safari und auf
iPhone/iPad über das Teilen-Menü („In Dateien sichern“, Mail, AirDrop) bzw.
als Download. Beim Speichern gibt es einen Schalter **„Endgültig einbetten“**:
aus = Markierungen bleiben in anderen Programmen änderbar; ein = alles wird
fest in die Seite geschrieben (für Dokumente, die man abgibt). Das gilt dann
auch für Formularfelder: Die Werte bleiben sichtbar, sind aber nicht mehr
änderbar (Entscheidung des Entwerfers). Standard ist „aus“.

## Regeln, die zählen

- Formularwerte werden als echte Feldwerte gespeichert, sodass das Formular
  beim Empfänger weiter als ausgefüllt gilt.
- Leuchtstift, Bemerkung, Wolke, freier Text und Zeichenelemente werden als
  Standard-PDF-Anmerkungen gespeichert, jeweils **mit** fertig gezeichnetem
  Aussehen, damit sie überall gleich erscheinen.
- Unterschriften und Fotos werden immer fest in die Seite geschrieben (nicht
  als lose Anmerkung), damit sie nicht versehentlich verschoben werden.
- Fotos werden im Browser verkleinert und als JPEG eingebettet; die
  Ausrichtung der Kamera (Hoch-/Querformat) wird beachtet. „Original“ bettet
  die Datei unverändert ein, sofern JPEG oder PNG; andere Formate (z. B.
  HEIC) werden mit höchster Qualität umgewandelt.
- Ungespeicherte Änderungen: Warnung beim Schliessen des Fensters. Der
  Arbeitsstand wird zusätzlich lokal zwischengespeichert, damit ein
  versehentlich geschlossener Tab auf dem iPhone keine Arbeit vernichtet.
- Gedrehte Seiten und Seiten mit ungewöhnlichem Ursprung müssen korrekt
  behandelt werden: Ein Element landet im gespeicherten PDF dort, wo es am
  Bildschirm lag.

## Technik (Entscheidungen des Entwerfers)

Der Auftraggeber hat das Wie übergeben; folgendes sind Entscheidungen des
Entwerfers:

- **Anzeige:** pdf.js (Mozilla) für Seiten, Textebene (für den Leuchtstift)
  und das Erkennen der Formularfelder.
- **Schreiben:** pdf-lib für Formularwerte, Anmerkungen, Bilder und
  Seitenoperationen. Wolke = Polygon-Anmerkung mit Wolkenrand und selbst
  erzeugtem Aussehen (Bögen entlang der Kanten).
- **Ein Modell in der Mitte:** Alle Elemente des Benutzers liegen als
  einfache Datenobjekte vor (Typ, Seite, Position in PDF-Koordinaten,
  Eigenschaften). Die Bildschirmebene zeichnet sie (SVG über der Seite), der
  Export schreibt sie ins PDF. Rückgängig/Wiederholen arbeitet auf diesem
  Modell. So lässt sich der Export ohne Oberfläche prüfen.
- **Offline:** Service Worker und Web-App-Manifest; Unterschriften und
  Zwischenstand in IndexedDB auf dem Gerät.
- **Kein Framework, kein Build.** Beide Bibliotheken liegen als feste
  Versionen im Projektordner.
- **Tests:** Die Export-Logik (Koordinaten, Formularwerte, Anmerkungen,
  Bildverkleinerung) wird automatisch im Browser geprüft, indem das erzeugte
  PDF wieder eingelesen wird. Bedienung wird im Browser an Mac- und
  iPhone-Grösse durchgespielt. Dazu ein kleiner Satz Test-PDFs: Formular mit
  Feldern, Scan ohne Text, Plan im Querformat, gedrehte Seite.

## Grenzen der ersten Version (Entscheidungen des Entwerfers)

- Anmerkungen, die **schon vor dem Öffnen** im PDF waren (auch eigene aus
  einer früheren Sitzung), werden angezeigt, lassen sich aber nicht
  verschieben oder ändern – nur in anderen Programmen. Ausnahme:
  Formularwerte bleiben immer änderbar.
- Die Wolke ist rechteckig; freie Vieleck-Wolken kommen später, falls nötig.
- Sehr grosse PDFs (mehrere hundert Seiten, grosse Pläne) können auf dem
  iPhone langsam sein; Seiten werden nur bei Bedarf gezeichnet.

## Reihenfolge innerhalb von Stufe 1

1. Grundgerüst: öffnen, anzeigen, zoomen, speichern – auf Mac und iPhone.
2. Formulare ausfüllen, freier Text, Datum.
3. Unterschrift.
4. Leuchtstift, Bemerkung, Änderungswolke, Zeichenelemente.
5. Fotos mit Qualitätswahl.
6. Seitenverwaltung und Zusammenfügen.
7. Offline-Installation (zum Home-Bildschirm hinzufügen).

Die Bereitstellung auf GitHub Pages erfolgt direkt nach Schritt 1.

Nach jedem Schritt ist die App benutzbar.

## Dem Erbauer überlassen

- Aufteilung in Dateien und Module, Benennung.
- Genaues Aussehen (Symbole, Farben, Abstände), solange die Skizzen oben und
  die Daumen-Bedienung eingehalten sind.
- Form der Wolkenbögen, JPEG-Qualitätsstufen, Standard-Schriftgrössen.
- Wie der Zwischenstand abgelegt und wieder angeboten wird.

## Geklärt mit dem Auftraggeber (2027-01-01)

- **Fotos:** Viele Fotos auf einmal (Fotodokumentation), nicht nur
  Einzelfotos. Siehe Werkzeug „Foto“.
- **Adresse:** GitHub Pages. Das Konto legt der Auftraggeber selbst an. Die
  Bereitstellung steht **am Anfang** (gleich nach dem Grundgerüst), damit
  ab dann auf dem echten iPhone getestet wird; Speichern über das
  Teilen-Menü und Offline-Betrieb gehen nur über https.
- **Testdokumente:** Der Erbauer erzeugt die Test-PDFs selbst (Formular mit
  echten Feldern, Scan ohne Text, Plan A1 quer mit vielen Linien, gedrehte
  Seite). Echte Beispiele reicht der Auftraggeber später nach; sie werden
  dann zusätzlich durchgespielt.

Folgerung des Entwerfers, solange echte Pläne fehlen: Die Anzeige wird von
Anfang an für grosse Seiten gebaut. Gezeichnet wird nur der sichtbare
Ausschnitt in der nötigen Auflösung, mit einer Obergrenze für die
Zeichenfläche, weil Safari auf dem iPhone grosse Flächen verweigert. Echte
Formularfelder und freier Text auf Scans werden gleichwertig behandelt.
