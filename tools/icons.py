# Erzeugt die PNG-Symbole aus icons/logo.svg:  python3 tools/icons.py
import os, re
from chrome import Chrome, ROOT

ICONS = os.path.join(ROOT, 'icons')
with open(os.path.join(ICONS, 'logo.svg')) as file:
    LOGO = file.read()

# iOS und Android runden selbst: dort reicht das Dunkelblau bis an den Rand.
SQUARE = re.sub(r' rx="21"', '', LOGO, count=1)
# Android schneidet bis auf die inneren 80 % weg: das Zeichen wird etwas kleiner.
BACKGROUND, MARK = re.fullmatch(r'(<svg.*?<rect.*?/>)(.*)</svg>\s*', SQUARE, re.S).groups()
MASKABLE = BACKGROUND + '<g transform="translate(48 48) scale(.85) translate(-47.25 -48.75)">' + MARK + '</g></svg>'

with Chrome() as chrome:
    page = chrome.page()
    page.call('Emulation.setDefaultBackgroundColorOverride', {'color': {'r': 0, 'g': 0, 'b': 0, 'a': 0}})
    for name, size, svg in [
        ('apple-touch-icon.png', 180, SQUARE),
        ('icon-192.png', 192, LOGO),
        ('icon-512.png', 512, LOGO),
        ('icon-maskable-512.png', 512, MASKABLE),
    ]:
        page.size(size, size)
        sized = svg.replace('<svg ', f'<svg style="position:fixed;inset:0;width:{size}px;height:{size}px" ', 1)
        page.js(f'document.body.innerHTML = {sized!r}; new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))')
        page.screenshot(os.path.join(ICONS, name))
        print(name, size)
