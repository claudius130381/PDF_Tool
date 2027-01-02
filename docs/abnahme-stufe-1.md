# Abnahme Stufe 1

Stand: 02.01.2027. Stufe 1 ist fertig gebaut und automatisch geprüft. Was nur an echten Geräten und in anderen Programmen zu sehen ist, steht unten als Liste zum Abhaken.

## 1. Was automatisch geprüft wurde

Alles in diesem Abschnitt lief in Google Chrome auf dem Mac.

**Nicht geprüft:** Safari, iPhone, iPad, Vorschau, PDFgear und Adobe Reader. In keinem dieser Programme wurde eine hier gespeicherte Datei geöffnet, und auf keinem dieser Geräte lief der Durchlauf. Dafür sind die Listen in den Abschnitten 2 und 3.

| Prüfung | Ergebnis |
|---|---|
| Alle Tests | 714 bestanden |
| Offline starten, ausfüllen, speichern, neue Version erhalten | 19 von 19 Punkten bestanden |
| Ein Dokument durch alle Werkzeuge, Fenster 1000 × 1700, mit der Maus | bestanden |
| Dasselbe in Telefongrösse 390 × 844, mit nachgestelltem Finger | bestanden |

Zuvor war keiner von fünf Läufen aller Tests fehlerfrei: Vier blieben stehen, einer endete mit drei Fehlern. Bei einem Stillstand wurde nachgemessen: Chrome hielt das Testfenster für verdeckt und zeichnete nicht weiter. Wahrscheinlich war das auch bei den anderen Läufen die Ursache, belegt ist es nicht. Seit Chrome mit zwei zusätzlichen Einstellungen startet, trat es nicht mehr auf.

Zwei Fehler der App aus der ersten Prüfung sind behoben: Die erste Seite ist auch bei gemischtem Hoch- und Querformat ganz zu sehen, und alle Anmerkungen tragen den Autor „PDF-Werk“.

**Der Durchlauf:** Formular öffnen, alle Felder ausfüllen, Datum mit „Heute“, unterschreiben, Text, Häkchen, Leuchtstift, Bemerkung, Linie, Pfeil, Rechteck, Oval und Freihand setzen, vier Schritte zurück und wieder vor. Dann eine Wolke mit Beschriftung, ein Foto auf der Seite, vier Fotos als Fotoseite, ein zweites PDF anhängen, eine Seite drehen, Seiten umsortieren und auf der gedrehten und der angehängten Seite weiterarbeiten, dort auch mit Unterstreichen und Durchstreichen. Danach wurde die App geschlossen, neu gestartet und der Arbeitsstand wiederhergestellt. Erst dann wurde gespeichert, einmal ohne und einmal mit „Endgültig einbetten“.

**Die beiden gespeicherten Dateien:**

- Zahl, Reihenfolge und Drehung der Seiten stimmen, ebenso alle Formularwerte.
- Jedes eingefügte Element liegt dort, wo es die App zeigt (höchstens 1,2 Punkt Abweichung, rund 0,4 mm), und hat dieselbe Farbe. Der Leuchtstift ist in der Datei absichtlich kräftiger.
- Ohne Einbetten sind die Markierungen normale PDF-Anmerkungen. Mit Einbetten sind sie Teil der Seite. Nur die Bemerkung bleibt eine Anmerkung, damit man ihren Text lesen kann.
- Unterschrift und Fotos sind in beiden Dateien fest in der Seite.
- Die Fotos stehen aufrecht und haben die erwartete Grösse. Aufnahmeort und andere Kameradaten sind nicht in der Datei.
- Beide Dateien lassen sich in der App wieder öffnen, ändern und nochmals speichern.

### Gefunden und behoben

- **Euro-Zeichen in freiem Text:** Die App zeigte eine Zeile mit „€“ etwas enger als die gespeicherte Datei. Jetzt steht jedes Zeichen am Bildschirm, wo es die Datei hat.
- **Mehrzeilige Formularfelder:** Der Text stand in der App etwas höher im Feld als in der Datei. Jetzt stehen die Zeilen gleich.
- **Sonderzeichen wie č, ł, ő:** Sie wurden in Text und Formularfeldern durch „?“ ersetzt. Jetzt lassen sich die Buchstaben Mittel- und Osteuropas sowie ≤, ≥, ≠, − und Δ schreiben.
- **Foto auf einer nachträglich gedrehten Seite:** Safari zeigte es nicht an. In der Datei war es immer vorhanden.

### Gefunden und noch offen

1. **Leuchtstift:** In der App ist er blasser als in der Datei. Siehe „Offene Entscheidungen“, Punkt 4.

## 2. Bitte am iPhone prüfen

Dauer: etwa 20 Minuten, ohne das Übertragen der Testdateien. Adresse: <https://claudius130381.github.io/PDF_Tool/>

Bereitlegen: ein PDF-Formular, ein eingescanntes PDF, einen grossen Plan, ein zweites PDF und 20 bis 50 Fotos in der Mediathek. Ein PDF sollte zusätzlich in einer Mail liegen.

**Einrichten und öffnen**

- [ ] **Zum Home-Bildschirm.** Adresse in Safari öffnen, „Teilen“, „Zum Home-Bildschirm“. → Symbol mit der Werkhalle, Name „PDF-Werk“.
- [ ] **Offline.** App einmal mit Internet vom Home-Bildschirm starten und schliessen. Flugmodus ein, wieder starten, ein PDF öffnen. → Alles geht wie mit Internet. Flugmodus wieder aus.
- [ ] **Aus „Dateien“.** „PDF öffnen“ und das Formular wählen. → Die Seite erscheint scharf. Mit zwei Fingern zoomen und schieben geht flüssig.
- [ ] **Aus Mail.** Anhang in Mail mit „In Dateien sichern“ ablegen, dann in der App öffnen. → Das PDF erscheint. Direkt aus Mail an die App senden geht nicht.

**Formular und Unterschrift**

- [ ] **Ausfüllen.** Textfelder, Ankreuzfeld und Auswahlliste antippen. → Tastatur oder Liste öffnet sich, das Feld bleibt sichtbar, die Seite springt nicht.
- [ ] **Datum.** In ein Datumsfeld tippen, dann „Heute“. → Das heutige Datum steht als TT.MM.JJJJ im Feld.
- [ ] **Unterschreiben.** Leiste unten nach links wischen, „Unterschrift“, mit dem Finger zeichnen, „Übernehmen“, auf die Seite tippen. → Die Linie folgt dem Finger, die Seite scrollt dabei nicht. Die Unterschrift lässt sich verschieben und vergrössern.
- [ ] **Gemerkt.** „Unterschrift“ nochmals antippen. → Die gezeichnete Unterschrift steht zur Auswahl.
- [ ] **Unterschrift aus Foto.** Auf weissem Papier mit dunklem Stift unterschreiben. „Unterschrift“, „Neue Unterschrift“, „Aus Foto“, das Blatt fotografieren oder ein Foto wählen. → Nur der Schriftzug bleibt, das Papier ist weg. Mit dem Regler „Hintergrund“ lässt sich nachstellen, mit Schwarz oder Blau die Farbe wählen. „Übernehmen“, auf die Seite tippen: dahinter bleibt die Seite sichtbar.

**Text und Markierungen**

- [ ] **Text mit Umlauten.** Werkzeug „T“, auf die Seite tippen, „Grüsse aus Zürich, Übung“ schreiben, daneben tippen. → Der Text bleibt an der Stelle, die Punkte auf Ü sind ganz zu sehen.
- [ ] **Leuchtstift auf Text.** In einem normalen PDF über eine Zeile streichen. → Die Farbe liegt genau auf den Wörtern, die Schrift bleibt schwarz lesbar.
- [ ] **Leuchtstift auf einem Scan.** Im eingescannten PDF streichen. → Ein durchscheinender Balken folgt dem Finger.
- [ ] **Bemerkung.** Werkzeug „Bemerkung“, tippen, schreiben, „Fertig“. → Gelbes Notizsymbol. Mit der Hand angetippt, öffnet es den Text wieder.
- [ ] **Wolke auf dem Plan.** Plan öffnen, ganz zu sehen eine Wolke ziehen und beschriften. Dann stark hineinzoomen und eine zweite ziehen. → Beide sind beim Zeichnen gut lesbar. Die zweite ist auf dem Plan feiner. Die Beschriftung steht neben der Wolke.
- [ ] **Wolke mit Pfeil.** Wolke wählen, in der Leiste „mit Pfeil“, eine Wolke ziehen und Text eingeben. → Der Text steht in einem Rahmen neben der Wolke, ein Pfeil zeigt vom Rahmen auf die Wolke. Mit der Hand den Text wegziehen: der Pfeil zeigt weiter auf die Wolke.
- [ ] **Formen.** Pfeil, Rechteck, Oval und Freihand zeichnen, eines verschieben, eines löschen, dann „Rückgängig“. → Die Seite scrollt beim Zeichnen nicht, das gelöschte Element kommt zurück.

**Fotos**

- [ ] **Viele auf einmal.** „Foto“, 20 bis 50 Fotos wählen, „Mittel“, vier pro Seite, „Einfügen“. → Der Balken läuft durch, alle Fotos stehen aufrecht. Danach speichern. Das darf einige Sekunden dauern.
- [ ] **Viele in „Original“.** Vorher alles Wichtige speichern, denn hier kann die App abstürzen. Dieselben Fotos mit „Original“ einfügen und speichern. → Ab 80 MB rät das Blatt zu „Mittel“. Bitte notieren: Anzahl Fotos, angezeigte Grösse, und ob die App beim Einfügen oder Speichern neu lädt oder sich schliesst. Ein Absturz ist hier ein Ergebnis, das wir brauchen: Wo die Grenze liegt, liess sich bisher nicht messen.
- [ ] **Qualität.** Ein einzelnes Foto wählen und „Klein“, „Mittel“ und „Original“ antippen. → Die angezeigte Grösse ändert sich. Je einmal einfügen: Auch „Klein“ ist noch erkennbar.
- [ ] **Auf die Seite.** Ein Foto mit „Auf diese Seite“ einfügen. → Es liegt in der Mitte und lässt sich verschieben und vergrössern.
- [ ] **HEIC.** Ein normal mit dem iPhone aufgenommenes Foto verwenden (Kamera-Einstellung „High Efficiency“). → Es erscheint richtig, nicht als Fehlermeldung.
- [ ] **Kamera.** „Foto“, dann „Aufnehmen“, hochkant fotografieren. → Das Foto steht aufrecht.

**Seiten**

- [ ] **Ordnen.** „Seiten“ öffnen: eine Seite drehen, eine löschen, eine lange drücken und verschieben. → Die Seiten stehen danach in dieser Ordnung. „Rückgängig“ holt die gelöschte Seite zurück.
- [ ] **Anhängen.** In der Übersicht ein zweites PDF anhängen. → Seine Seiten kommen hinter die aktuelle Seite.

**Unterbrechen und speichern**

- [ ] **Unterbrechen.** Mitten in der Arbeit zum Home-Bildschirm wechseln, die App nach oben wegwischen und neu starten. → „Letzten Arbeitsstand … wiederherstellen?“ Danach ist alles wieder da.
- [ ] **Teilen.** „Speichern“, dann „In Dateien sichern“. → Neue Datei „…-bearbeitet.pdf“, das Original ist unverändert.
- [ ] **Herunterladen.** Nochmals „Speichern“, diesmal „Stattdessen herunterladen“. Der Knopf steht von Anfang an da. → Die Datei liegt in „Dateien“ unter „Downloads“.

**Aussehen**

- [ ] **Dunkelmodus.** Am iPhone einschalten. → Leisten dunkel, Seiten weiss, alles lesbar.
- [ ] **Querformat.** iPhone drehen. → Nichts liegt unter der Kamera-Aussparung, alle Knöpfe sind erreichbar.

**iPad** (falls vorhanden)

- [ ] **Kurz durchspielen.** App auf dem iPad öffnen, ein Formular ausfüllen, mit Finger oder Apple Pencil unterschreiben, speichern, einmal hoch und einmal quer. → Alle Knöpfe sind erreichbar, die Linie folgt dem Stift, die Seite scrollt beim Zeichnen nicht.

## 3. Bitte am Mac prüfen

Ein Dokument mit allen Werkzeugen bearbeiten und zweimal speichern: einmal ohne und einmal mit „Endgültig einbetten“. Beide Dateien in Vorschau und in PDFgear öffnen, wenn vorhanden auch in Adobe Reader.

- [ ] Jedes Element hat denselben Ort und dieselbe Farbe wie in der App. Der Leuchtstift ist etwas kräftiger.
- [ ] Freier Text mit Umlauten ist vollständig und nicht abgeschnitten.
- [ ] **Ohne Einbetten:** Wolke, Text und Formen lassen sich anklicken und verschieben.
- [ ] **Mit Einbetten:** Sie lassen sich nicht mehr verschieben. Formularfelder sind nicht mehr änderbar.
- [ ] Unterschrift und Fotos sind in beiden Dateien fest.
- [ ] Der Text der Bemerkung lässt sich in beiden Dateien lesen.
- [ ] Liste der Kommentare: Steht die Beschriftung der Wolke einmal oder zweimal da? Bitte notieren, beides ist möglich.
- [ ] **Safari:** <https://claudius130381.github.io/PDF_Tool/tests/> öffnen und im Vordergrund lassen, bis oben ein Ergebnis steht (rund drei Minuten). → „ALLE BESTANDEN: 714“, am Mac mit dem Zusatz „davon … hier nicht ausführbar“ (Finger-Tests und eine Prüfung, die nur auf dem eigenen Rechner läuft). Sonst bitte den angezeigten Text schicken. Ausserdem ein eigenes PDF in Safari ausfüllen und speichern. → Die Datei liegt im Ordner „Downloads“ (oder dort, wo Safari nachfragt). In Chrome und Edge öffnet „Speichern“ den Dialog zum Wählen des Orts.

Hilfreich wären auch einige echte Formulare und Pläne. Bisher wurde nur mit selbst erzeugten PDFs geprüft.

## 4. Bekannte Grenzen

**Öffnen und Bearbeiten**

- PDFs mit Passwort zum Öffnen und XFA-Formulare gehen nicht.
- Einzelne beschädigte oder ungewöhnlich gebaute PDFs lassen sich anzeigen, aber nicht speichern. Die App lehnt sie gleich beim Öffnen ab und sagt es.
- Markierungen aus einer früher mit PDF-Werk gespeicherten Datei (Text, Häkchen, Formen, Wolken, Bemerkungen, Leuchtstift) sind nach dem Öffnen wieder änderbar, ausser sie wurden eingebettet oder die Datei wurde dazwischen in einem anderen Programm gespeichert. Unterschriften und Fotos bleiben fest. Formularwerte bleiben änderbar, ausser sie wurden eingebettet.
- Sehr grosse PDFs können auf dem iPhone langsam sein.
- Ist in zwei Tabs ein PDF offen, sichert nur der erste den Arbeitsstand. Der zweite sagt es. Ein Tab, in dem nur die Startseite steht, stört nicht.
- Ist ein grosses Dokument für die automatische Sicherung zu gross, versucht es die App erst wieder, wenn Seiten oder Fotos dazukommen oder wegfallen. Sie sagt es einmal.
- **Safari kann gespeicherte Daten löschen,** wenn man die App länger nicht benutzt, im Browser schon nach etwa sieben Tagen. Dann sind der nicht gespeicherte Arbeitsstand und die gemerkte Unterschrift ohne Meldung weg. Darum vor einer längeren Pause immer speichern und die App vom Home-Bildschirm aus benutzen. Gespeicherte PDFs sind nicht betroffen.

**Formulare**

- In Listen mit Mehrfachauswahl lässt sich nur ein Wert wählen.
- Schrift mit automatischer Grösse wird höchstens 12 Punkt gross.
- Ungewöhnlich gebaute Formularfelder können beim Einbetten verrutschen.

**Text und Markierungen**

- Schreiben lassen sich die Zeichen West-, Mittel- und Osteuropas in lateinischer Schrift. Andere (Emoji, Kyrillisch, Griechisch) werden im gezeichneten Text durch „?“ ersetzt. Die App sagt das. Dasselbe gilt, wenn in einem Dokument mehr als rund 30 verschiedene Sonderzeichen ausserhalb Westeuropas vorkommen.
- Wolken sind immer rechteckig.
- Unterschrift aus Foto: gut geht dunkler Stift auf hellem, unliniertem Papier. Linien, Stempel oder Text auf dem Foto bleiben mit stehen.
- Leuchtstift, Unterstreichen und Durchstreichen lassen sich löschen, aber nicht verschieben.
- Der Leuchtstift kann bei sehr engen Spalten auch die Nachbarspalte erfassen.
- Das Symbol einer Bemerkung bleibt auf gedrehten Seiten aufrecht. Andere Programme und auch diese App nach dem Wiederöffnen zeigen es womöglich gedreht oder etwas verschoben.

**Fotos**

- Ein einzelnes Foto mit offenem Schloss wird beim normalen Speichern eine Anmerkung: Es liegt über den Formularfeldern und lässt sich in anderen Programmen verschieben und löschen, in PDF-Werk nach dem Wiederöffnen nicht mehr. Mit geschlossenem Schloss, im Fotorahmen eines Formulars und mit «Endgültig einbetten» steht es fest in der Seite; über Formularfeldern wird es dann in anderen Programmen von den Feldern überdeckt, ausser es wurde eingebettet.
- Die Wolke lässt sich in PDFgear nicht anfassen (dort ausprobiert: als Rechteck mit Wolkenrand gespeichert, würde sie beim Bearbeiten zum blossen Rechteck). In PDF-Werk bleibt sie nach dem Wiederöffnen änderbar.
- Fotoseiten sind nach dem Einfügen fest. Nur die Bildunterschriften bleiben änderbar.
- iPhone-Fotos mit erweitertem Farbraum (Display P3) können in „Original“ etwas matter wirken.

**Seiten**

- Formularfelder eines angehängten PDFs werden zu festem Inhalt.
- Lesezeichen fallen weg, sobald Seiten gelöscht oder umsortiert werden.

## 5. Offene Entscheidungen

1. **Text ändern: genau treffen oder grosszügig?** Mit dem Textwerkzeug muss man vorhandenen Text genau treffen, sonst beginnt ein neuer.
   - a) So lassen: Man kann dicht neben vorhandenem Text neuen setzen.
   - b) Grössere Trefferfläche: leichter zu ändern, aber schwieriger, dicht daneben zu schreiben.
   - *Empfehlung:* b, mit einem kleinen Rand.
2. **Reihenfolge der Werkzeuge?** Auf dem iPhone erreicht man „Unterschrift“ und „Foto“ nur durch Wischen.
   - a) So lassen.
   - b) Beide nach vorne, direkt hinter „Häkchen“. Unterstreichen und Durchstreichen rücken nach hinten.
   - *Empfehlung:* b.
3. **Sollen sich auf grossen Plänen auch andere Grössen dem Zoom anpassen?** Heute tut das nur die Wolke. Text, Häkchen, Bemerkungen und Linien sind auf einem A1-Plan sehr klein.
   - a) So lassen und die Grösse von Hand wählen.
   - b) Alle wie die Wolke, auf normalen A4-Seiten unverändert.
   - *Empfehlung:* b.
4. **Leuchtstift in der App so kräftig wie in der Datei?** Heute ist er in der App blasser, damit die Schrift in jedem Browser lesbar bleibt.
   - a) So lassen.
   - b) Angleichen.
   - *Empfehlung:* b, falls die Schrift unter dem Leuchtstift auf dem iPhone gut lesbar ist (Punkt „Leuchtstift auf Text“).
