# Vor jeder Veröffentlichung:  python3 tools/release.py
# Schreibt die Programmdateien mit ihren Prüfsummen in sw.js und erhöht VERSION,
# wenn sich etwas geändert hat. Erst daran erkennen die Geräte eine neue Version.
import base64, hashlib, json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SW = os.path.join(ROOT, 'sw.js')

paths = ['index.html', 'manifest.webmanifest']
for folder in ('css', 'icons', 'js', 'vendor'):
    for where, folders, names in os.walk(os.path.join(ROOT, folder)):
        paths += [os.path.relpath(os.path.join(where, name), ROOT) for name in names
                  if not name.startswith('.') and not name.endswith('.md')]


def checksum(path):
    with open(os.path.join(ROOT, path), 'rb') as file:
        return 'sha256-' + base64.b64encode(hashlib.sha256(file.read()).digest()).decode()


with open(SW, encoding='utf-8') as file:
    source = file.read()
lines = ''.join(f"  {json.dumps(path)}: '{checksum(path)}',\n".replace('"', "'") for path in sorted(paths))
# Auch eine Änderung an sw.js selbst soll auf den Geräten ankommen; das merkt der
# Browser ohne VERSION, weil er sw.js Byte für Byte vergleicht.
version = int(re.search(r'^const VERSION = (\d+);$', source, re.M).group(1))
old = re.search(r'^const PRECACHE = \{\n(.*?)^\};$', source, re.M | re.S)
if old.group(1) == lines:
    print(f'Nichts geändert, Version bleibt {version}.')
else:
    source = source[:old.start(1)] + lines + source[old.end(1):]
    source = source.replace(f'const VERSION = {version};', f'const VERSION = {version + 1};', 1)
    with open(SW, 'w', encoding='utf-8') as file:
        file.write(source)
    print(f'Version {version + 1}: {len(paths)} Dateien. Bitte sw.js mit einchecken.')
