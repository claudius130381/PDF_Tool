# PDF-Werk

Eine kleine Web-App für iPhone, iPad und Mac, mit der man PDFs

- ausfüllt und unterschreibt,
- mit Text, Bemerkungen, Markierungen und Änderungswolken versieht,
- mit Fotos ergänzt,
- und deren Seiten dreht, ordnet, löscht oder anhängt.

**Alles bleibt auf dem Gerät.** PDFs, Fotos und Unterschriften werden nirgends hochgeladen. Die App lädt nur ihre eigenen Programmdateien. Gespeichert wird immer als neue Datei, das Original bleibt, wie es ist.

## Öffnen

Die Adresse der App im Browser öffnen (Safari oder Chrome). Nach dem ersten Besuch funktioniert sie auch ohne Internet.

**Auf dem iPhone als App:**

1. Die Adresse in Safari öffnen.
2. Auf „Teilen“ tippen (Quadrat mit Pfeil nach oben).
3. „Zum Home-Bildschirm“ wählen und bestätigen.
4. Die App einmal mit Internet vom Home-Bildschirm starten. Danach geht sie auch im Flugmodus.

Gibt es eine neue Version, erscheint oben „Neue Version verfügbar“ mit dem Knopf „Neu laden“. Die App lädt nie von selbst neu, solange sie offen ist.

## Für die Entwicklung

Kein Node, kein Build-Schritt: Die Dateien werden so ausgeliefert, wie sie hier liegen.

```
python3 -m http.server 8000        # dann http://localhost:8000/ öffnen
```

### Vor jeder Veröffentlichung

Zuerst alle Änderungen einchecken, dann:

```
python3 tools/release.py
git commit -m "Neue Version" sw.js
```

**Ohne diesen Schritt bekommen die Geräte die Änderungen nicht.** Das Skript trägt alle Programmdateien mit ihren Prüfsummen in `sw.js` ein und erhöht dort `VERSION`, wenn sich etwas geändert hat. Bei nicht eingecheckten Programmdateien bricht es ab. Der Test `precache` schlägt fehl, wenn der Schritt vergessen ging oder eine Datei in der Liste fehlt.

### Tests

Sie brauchen macOS mit Google Chrome.

```
bash tests/run.sh                  # alle Tests
bash tests/run.sh <name>           # nur tests/<name>.test.js
python3 tests/offline.py           # echter Service Worker: offline starten, neue Version
```

Im Browser: `http://localhost:8000/tests/`, einzelne Dateien mit `?only=<name>`.

### App-Symbole

`icons/logo.svg` ist die Vorlage. Die PNG-Dateien daraus neu erzeugen:

```
python3 tools/icons.py
```

### Fremde Bibliotheken

pdf.js und pdf-lib liegen unverändert in `vendor/`, siehe `vendor/README.md`. Nach einem Austausch von pdf.js sollen alle, die noch einen alten Tab offen haben, diesen neu laden.
