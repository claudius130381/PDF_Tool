# Übergabe

Stand: 2027-01-02. Diese Datei wird nach jedem abgeschlossenen Arbeitsschritt nachgeführt.

## Wo wir stehen

- **Stufe 1** ist fertig, abgenommen und auf `main` und `stufe-1` (gleich). Die Website läuft von `stufe-1`.
- **Stufe 2, erster Teil: Vermassung.** Entwurf und Bauplan sind freigegeben. Gebaut wird auf dem Zweig `stufe-2` (nur lokal, nicht hochgeladen).
- Bauweise: «mit Prüfern» (superpowers:subagent-driven-development). Je Paket ein Bearbeiter, danach ein unabhängiger Prüfer. Nach Paket 8 (Ende Schritt 1) anhalten.

## Dateien

- Entwurf: `docs/superpowers/specs/2027-01-02-vermassung-design.md`
- Bauplan: `docs/superpowers/plans/2027-01-02-vermassung.md` (12 Pakete; Schritt 1 = Pakete 1–8, Schritt 2 = 9–12)
- Abnahme Stufe 1 mit Testzahl: `docs/abnahme-stufe-1.md`
- Laufzettel des Baus (nicht im Repository, nur im Arbeitsordner): `.superpowers/sdd/2027-01-02-vermassung/progress.md` mit Vorprüfung, Entscheiden und Stand je Paket; daneben Auftrag (`task-N-brief.md`) und Bericht (`task-N-report.md`) je Paket.

## Erledigt

- Vorprüfung des Bauplans auf Widersprüche, Entscheide im Laufzettel.

## In Arbeit

- **Paket 1 (Rechnen, `js/measure.js`)**: Bearbeiter gestartet, Ausgangs-Commit `a67d96b`. Noch kein Ergebnis, noch nicht geprüft. Ob es fertig ist, zeigt `git log` (Commits nach `a67d96b`) und `task-1-report.md`.

## Offen

- Pakete 2–8, dann Halt für den Auftraggeber; danach Pakete 9–12.
- Gesamtprüfung über den ganzen Zweig am Schluss.

## Nächster Schritt

1. Paket 1: Bericht lesen, Prüfer ansetzen, Befunde beheben lassen, im Laufzettel abschliessen.
2. Paket 2 beginnen.

## Regeln, die gelten

- Hochladen: `stufe-2` und `main` nur mit ausdrücklichem Ja des Auftraggebers. Für `stufe-1` gilt die Dauererlaubnis nach abgenommenen Schritten.
- Nichts verlässt das Gerät, keine neue Bibliothek ohne Rückfrage, kein Passwort oder Token eingeben.
- Öffentliches Repository: keine Namen, E-Mail-Adressen, lokalen Pfade oder echten PDFs des Auftraggebers in Dateien.
- Freigabe-Regel nach Änderungen an Programmdateien: committen, `python3 tools/release.py`, `sw.js` committen.
- Sprache mit dem Auftraggeber: Deutsch, Schweizer Schreibweise, einfache Worte.

## Offene Fragen an den Auftraggeber

- Safari-Lauf der Testseite (erwartet: «ALLE BESTANDEN: 655, davon 7 hier nicht ausführbar»).
- «Čapek Łukasz Őri» in PDFgear und Vorschau ansehen.
- Wolke «mit Pfeil» und Unterschrift «Aus Foto» mit echtem Foto ausprobieren.
- Später: Ja zum Hochladen von `stufe-2`, damit Schritt 1 am iPhone ausprobiert werden kann.
