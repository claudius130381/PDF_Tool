# PDF-Werk: Vermassung (Stufe 2, erster Teil) – Design

Stand: 2027-01-02 · Status: vom Auftraggeber freigegeben (2027-01-02)

Baut auf Stufe 1 auf (`2027-01-01-pdf-werkzeug-design.md`). Die übrigen Punkte
von Stufe 2 (Liste der Anmerkungen, Teilen, Suchen, Komprimieren …) bekommen
je einen eigenen Entwurf.

## Absicht

Auf einem Plan direkt in der App **messen und Masse einzeichnen**, ohne ein
CAD-Programm: auf der Baustelle am iPhone rasch eine Strecke ablesen, im Büro
ein Mass verbindlich für andere festhalten. Beides ist dem Auftraggeber gleich
wichtig.

Ein falsches Mass ist schlimmer als kein Mass. Darum zeigt die App nie eine
Zahl ohne festgelegten Massstab, und sie hilft beim genauen Treffen der Punkte.

## Ziele

Vom Auftraggeber entschieden:

1. **Massstab festlegen**, ein Massstab je Seite. Meist gilt auf einem Blatt nur
   einer; für ein Detail in anderem Massstab stellt man kurz um.
2. **Jedes Mass führt seinen Massstab selbst mit.**
3. Masse: **Strecke, Kettenmass, Fläche mit Umfang, Winkel.**
4. **Einheit je Mass wählbar.**
5. **Lupe** beim Setzen der Punkte, an allen Geräten.
6. **Einrasten** an Linien des Plans, nur wo der Plan echte Linien hat
   (aus CAD exportiert). Gescannte Pläne: ohne Einrasten, nur Lupe.
7. Messen und Einzeichnen sind **ein Werkzeug**: ein gemessenes Mass steht auf
   dem Plan; wer es nur ablesen wollte, löscht es.
8. Im PDF stehen die Masse als **echte Mass-Anmerkungen** mit Massstab
   („Weg A“). Beim Speichern mit „Endgültig einbetten“ werden sie feste Striche.

Vom Entwerfer ergänzt (nicht vom Auftraggeber bestätigt, im Folgenden als
solche gekennzeichnet): Einzelheiten zu Aussehen, Einheiten, Bedienung.

## Nicht-Ziele

- Massstab-Bereiche auf dem Blatt (Rechtecke mit eigenem Massstab): verworfen,
  weil meist nur ein Massstab gilt.
- Einrasten auf gescannten Plänen (Kanten im Bild erkennen).
- Den Massstab aus der Beschriftung des Plans lesen („M 1:100“).
- Volumen, Stückzahlen, Masslisten als Tabelle, Export der Masse.
- Radius- und Durchmessermasse, Höhenkoten.
- Masse aus anderen Programmen bearbeiten (gehört zu „Anmerkungen aus anderen
  Programmen“, eigener Entwurf).

## Anti-Ziele

- Ein Mass, das eine falsche Zahl zeigt, ohne dass man es merkt: nach Ändern
  des Massstabs, nach Drehen der Seite, nach Speichern und Wiederöffnen, auf
  Seiten mit ungewöhnlicher Einheit (`/UserUnit`) oder verschobenem Blatt
  (`/CropBox`).
- Eine Lupe, die am iPhone vom Finger verdeckt wird.
- Ein Plan, der wegen der Linien-Suche fürs Einrasten spürbar langsamer
  scrollt oder zoomt. Die Geschwindigkeit aus Stufe 1 bleibt.

## Randbedingungen

Wie Stufe 1: reine Web-App ohne Build, alles auf dem Gerät, keine Anfrage an
fremde Adressen, keine neue Bibliothek (pdf.js und pdf-lib genügen). Öffentlich
einsehbarer Code ohne persönliche Angaben. Nach jeder Änderung an
Programmdateien gilt die Freigabe-Regel (`tools/release.py`, `sw.js`).

## Bauweisen

**Masse im PDF**

- *A, gewählt:* Anmerkungen der Arten `/Line`, `/PolyLine`, `/Polygon` mit
  `/IT` (`LineDimension`, `PolyLineDimension`, `PolygonDimension`) und
  `/Measure`. Andere Programme erkennen sie als Mass; in PDF-Werk bleiben sie
  über die eigenen Daten (wie `roundtrip.js` in Stufe 1) änderbar. Nachteil:
  Wer ein Mass in einem anderen Programm ändert, bekommt dessen Zeichnung.
- *B, verworfen:* gewöhnliche Striche und Text. Überall gleich, aber niemand
  sonst erkennt ein Mass, und der Massstab steht nur in den eigenen Daten.
- Der Auftraggeber wählte A, weil „Endgültig einbetten“ die feste Fassung bei
  Bedarf ohnehin liefert.

**Einrasten**

- *Gewählt:* die Linien aus dem Seiteninhalt lesen (Zeichenbefehle über
  pdf.js), auf dem Gerät.
- *Verworfen:* Kanten im gezeichneten Bild suchen: ungenau, und Scans sind
  ausgenommen.

## Verhalten

### Massstab

- Gilt je Seite. Fehlt er, fragt die App beim ersten Punkt eines Masses danach
  und setzt vorher nichts.
- Zwei Wege: **eintippen** (`1:100`, auch `1:2.5`; Vergrösserung `2:1`) oder
  **kalibrieren** (zwei Punkte mit Lupe und Einrasten setzen, dann die wahre
  Länge samt Einheit eingeben, z. B. `5.00 m`).
- Ein kalibrierter Massstab ist selten rund. Angezeigt wird er als
  `≈ 1:98.7 (kalibriert)`, gerechnet wird mit dem genauen Wert.
- Solange das Mass-Werkzeug gewählt ist, steht der Massstab der Seite in der
  Werkzeugleiste und lässt sich dort ändern.
- *Entwerfer:* **Umstellen gilt nur für neue Masse** und fragt nichts. So
  misst man ein Detail in 1:20 und stellt zurück, ohne dass sich vorhandene
  Masse ändern.
- *Entwerfer:* War der Massstab falsch, gibt es daneben **„Massstab
  korrigieren“**: Alle Masse der Seite, die den bisherigen Massstab tragen,
  werden auf den neuen umgerechnet; Masse mit anderem Massstab bleiben. Ein
  Schritt im Verlauf (Rückgängig stellt alles wieder her).
- Jedes Mass zeigt seinen Massstab im Attributmenü; dort lässt er sich für
  dieses eine Mass ändern. Weicht er vom Massstab der Seite ab, steht er klein
  hinter der Masszahl (`1.20 m (1:20)`), auch in der Datei.
- Eingetippte Massstäbe beziehen sich auf die Blattgrösse, wie sie im PDF
  steht (1 Punkt = 1/72 Zoll, mal `/UserUnit` der Seite).
- *Entwerfer:* Eine neue Seite im selben Dokument schlägt den zuletzt
  gewählten Massstab vor, übernimmt ihn aber nicht ungefragt.

### Punkte setzen: Lupe und Einrasten

- **Lupe:** runde, vergrösserte Ansicht der Stelle mit Fadenkreuz. Sie zeigt
  den Plan schärfer als die Seite daneben (eigens gezeichnet, nicht das
  vorhandene Bild aufgeblasen).
  - Finger: Finger auflegen, die Lupe erscheint oberhalb des Fingers (am
    oberen Rand: daneben). Verschieben zielt; Loslassen setzt den Punkt.
  - Maus: die Lupe folgt dem Zeiger, Klick setzt den Punkt.
- **Einrasten:** In der Nähe eines Linienendes oder einer Kreuzung zweier
  Linien springt das Fadenkreuz dorthin und zeigt ein Zeichen (Ende: Quadrat,
  Kreuzung: Kreuz). Ein Schalter in der Leiste stellt es ab.
- Hat die Seite keine Linien (Scan), bleibt der Schalter grau mit dem Hinweis
  „Dieser Plan hat keine Linien zum Einrasten“.
- *Entwerfer:* Eingerastet wird auch an den Punkten schon gesetzter Masse
  derselben Seite (ein Mass dort fortsetzen, wo das letzte endet), nicht an
  den übrigen Elementen aus Stufe 1.
- *Entwerfer:* Fangradius 12 px am Bildschirm; Enden gehen vor Kreuzungen.
  Nur gerade Strecken und die Enden von Kurven zählen. Umschalt am Mac hält
  die Richtung waagrecht, senkrecht oder in 45° (wie bei der Linie in Stufe 1).

### Die Masse

Alle: Farbe, Strichstärke, Schriftgrösse wie bei den Formen aus Stufe 1
nachträglich änderbar; auf grossen Plänen wachsen neue Masse wie die übrigen
Elemente (`planFactor`). *Entwerfer:* Die Masszahl läuft bei Strecke und
Kettenmass entlang der Masslinie, wie auf Plänen üblich, und ist immer von unten
oder von rechts lesbar, nie auf dem Kopf; bei Fläche und Winkel steht sie
waagrecht. Wird die Seite danach gedreht, gilt dieselbe Regel neu für die
gedrehte Ansicht (anders als freier Text, der mit dem Blatt dreht). Verschieben, Punkte einzeln verschieben (Griffe, mit Lupe), löschen,
Rückgängig, Zwischenstand: wie die übrigen Elemente.

```
  |<-------- 4.25 m -------->|          Strecke

  |<- 1.20 ->|<- 2.05 ->|<- 1.00 ->|    Kettenmass

  +-----------+
  |  12.40 m² |                         Fläche (Umfang zuschaltbar)
  |  U 14.20 m|
  +-----------+

     \
      \  37.5°                          Winkel
       \______
```

- **Strecke:** zwei Punkte. Masslinie mit Endstrichen und Zahl über der Mitte.
  *Entwerfer:* Die Masslinie lässt sich quer zur gemessenen Strecke
  wegziehen (dritter Griff in der Mitte); dann führen Hilfslinien von den
  Messpunkten zur Masslinie. Der Wert bleibt die Strecke zwischen den Punkten.
- **Kettenmass:** die ersten zwei Punkte legen die Richtung fest; jeder weitere
  Punkt wird senkrecht auf diese Gerade bezogen. Beenden mit Doppeltipp oder
  „Fertig“. Je Abschnitt eine Zahl; im Attributmenü zuschaltbar: Gesamtmass.
- **Fläche:** Eckpunkte nacheinander, schliessen durch Tipp auf den ersten
  Punkt oder „Fertig“. Zahl in der Mitte der Fläche; Umfang zuschaltbar.
  Überschneidet sich der Umriss selbst, meldet die App es und rechnet nicht.
- **Winkel:** drei Punkte (Schenkel, Scheitel, Schenkel). Bogen mit Gradzahl,
  immer der Winkel zwischen 0° und 180°.
- Während des Setzens zeigt die Leiste den laufenden Wert.

### Einheit und Zahl

- Länge: `mm`, `cm`, `m`. Fläche: `mm²`, `cm²`, `m²`. Winkel: Grad.
- Je Mass im Attributmenü wählbar, samt Anzahl Nachkommastellen (0 bis 3).
  Die zuletzt gewählte Einstellung gilt für das nächste neue Mass.
- *Entwerfer:* Vorgabe `m` mit zwei Stellen, `cm` mit einer, `mm` ohne;
  Winkel mit einer. Dezimalpunkt (`4.25 m`), kein Tausendertrenner.
- Die Zahl folgt immer aus Punkten, Massstab und Einheit; sie lässt sich
  nicht von Hand überschreiben.

### Im PDF

- Strecke: `/Line`, `/IT /LineDimension`, Hilfslinien über `/LL`, `/LLE`,
  `/LLO`. Kettenmass: `/PolyLine`, `/IT /PolyLineDimension`. Fläche:
  `/Polygon`, `/IT /PolygonDimension`.
- Jede trägt `/Measure` (`/Subtype /RL`) mit dem Massstab als Text (`/R`) und
  den Zahlenformaten für Länge und Fläche (`/X`, `/D`, `/A`), `/Contents` mit
  dem angezeigten Wert und ein eigenes Erscheinungsbild (`/AP`), damit sie
  überall gleich aussehen, solange niemand sie ändert.
- **Winkel:** Das PDF-Format kennt kein Winkelmass. Er wird als `/PolyLine`
  mit Erscheinungsbild und dem Wert in `/Contents` geschrieben; andere
  Programme sehen Striche mit Text.
- Der Massstab der Seite und alles, was PDF-Werk zum erneuten Bearbeiten
  braucht, steht in den eigenen Daten wie bei den Elementen aus Stufe 1.
- Hat ein anderes Programm ein Mass verändert (verschoben, Text geändert), erkennt
  PDF-Werk das beim Öffnen und lässt dieses Mass, wie es ist: Es bleibt eine
  fremde Anmerkung und ist in PDF-Werk nicht mehr änderbar. Nichts wird
  stillschweigend zurückgesetzt. (Stufe 1 setzt solche Änderungen an den
  übrigen Elementen heute beim nächsten Speichern zurück; das zu ändern gehört
  zum Entwurf „Anmerkungen aus anderen Programmen“.)
- Eine ältere Fassung der App (etwa offline zwischengespeichert) darf eine
  Datei mit Massen öffnen, ohne die Masse zu verlieren: Sie sieht sie als
  gewöhnliche Anmerkungen.
- „Endgültig einbetten“: Masse werden Seiteninhalt (Striche und Text); der
  Massstab der Seite bleibt in den eigenen Daten, damit man weiter messen kann.
- Zeichen: Die Schrift aus Stufe 1 kann `²` und `°`.

## Dem Bauenden überlassen

- Datenform der Masse im Zustand und Aufteilung in Dateien, im Stil von
  Stufe 1 (reines Modell, Zeichner je Typ, Renderer je Typ, Tests je Datei).
- Wie die Linien einer Seite gesammelt, zwischengespeichert und durchsucht
  werden, solange das Anti-Ziel zur Geschwindigkeit hält; eine Obergrenze für
  sehr linienreiche Pläne samt Verhalten darüber (Einrasten dann aus, mit
  Hinweis) ist erlaubt.
- Genaue Masse von Endstrichen, Abständen, Lupe (Grösse, Vergrösserung).
- Ein Symbol je Mass-Art in der Werkzeugleiste oder ein Werkzeug mit Auswahl.

## Abnahme

- Rechenprobe: auf einem erzeugten Plan mit bekannten Strecken, Flächen und
  Winkeln stimmen die Werte bei 1:1, 1:20, 1:100 und nach Kalibrieren, auf
  gedrehten Seiten, mit `/UserUnit` und versetzter `/CropBox`.
- Speichern, wieder öffnen: gleiche Werte, weiter änderbar; mit Einbetten:
  gleiche Zeichnung als Seiteninhalt.
- Einrasten trifft Enden und Kreuzungen eines erzeugten Plans auf 0.1 Punkt.
- Am iPhone verdeckt der Finger die Lupe nie.
- Der Auftraggeber öffnet eine Testdatei in PDFgear und in Acrobat oder der
  Vorschau und meldet, wie die Masse dort erscheinen.

## Bauen in zwei Schritten

1. Massstab (eintippen, kalibrieren), Lupe, Einrasten, Strecke, Speichern und
   Wiederöffnen. Danach probiert der Auftraggeber aus.
2. Kettenmass, Fläche mit Umfang, Winkel.
