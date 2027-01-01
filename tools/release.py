# Vor jeder Veröffentlichung:  python3 tools/release.py
# Schreibt die Programmdateien mit ihren Prüfsummen in sw.js und erhöht VERSION,
# wenn sich etwas geändert hat. Erst daran erkennen die Geräte eine neue Version.
# Änderungen vorher einchecken: veröffentlicht wird nur, was in Git steht.
import base64, hashlib, json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SW = os.path.join(ROOT, 'sw.js')

FILES = ['index.html', 'manifest.webmanifest']
FOLDERS = ['css', 'icons', 'js', 'vendor']


def git(*args):
    done = subprocess.run(['git', '-C', ROOT, *args, '--', *FILES, *FOLDERS], check=True, stdout=subprocess.PIPE)
    return [line for line in done.stdout.decode().split('\0') if line]


if os.path.exists(os.path.join(ROOT, '.git')):
    # Eine Datei, die auf dem Server fehlt oder anders ist, würde jede neue Version blockieren.
    open_changes = git('status', '--porcelain', '-z', '--untracked-files=all')
    if open_changes:
        sys.exit('Zuerst einchecken oder entfernen, dann nochmals:\n  ' + '\n  '.join(open_changes))
    paths = git('ls-files', '-z')
else:  # eine Kopie ohne Git, siehe tests/offline.py
    paths = FILES + [os.path.relpath(os.path.join(where, name), ROOT) for folder in FOLDERS
                     for where, _, names in os.walk(os.path.join(ROOT, folder)) for name in names]
paths = [path for path in paths if not os.path.basename(path).startswith('.') and not path.endswith('.md')]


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
