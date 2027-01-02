// Seitenübersicht in der echten App.
import { test, assert, assertEqual } from './runner.js';
import { openInApp, pointer, until, fullyInWidth } from './app-driver.js';
import {
  makeTextPdf, makeFormPdf, makeMixedPdf, makeOwnerProtectedPdf, makeHeaderlessPdf, makeMiscountedPdf,
} from './fixtures.js';
import { openPdf } from '../js/viewer.js';
import { MSG } from '../js/messages.js';

const PHONE = { width: 390, height: 844 };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function withPages(body, { pages = 3, bytes, size = { width: 1000, height: 900 }, open = true, pointerType } = {}) {
  const app = await openInApp(bytes ?? await makeTextPdf(pages), size);
  const { doc, win } = app;
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const a = {
    ...app, $, all,
    rows: () => all('#pages-panel li'),
    sheets: () => all('#viewer .page'),
    order: () => all('#pages-panel li').map((li) => li.dataset.pageId),
    shown: () => all('#viewer .page').map((el) => el.dataset.pageId),
    act: (i, name) => a.rows()[i].querySelector(`[data-act="${name}"]`),
    thumb: (i) => a.rows()[i].querySelector('.page-thumb'),
    middle: (el) => { const b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; },
    hand: pointer(app, { pointerType }),
    status: () => $('#pages-panel .pages-status').textContent,
    undo: () => $('#undo').click(),
    canUndo: () => !$('#undo').disabled,
    // Datei anhängen wie über den Dateidialog.
    async append(data, name = 'b.pdf') {
      const transfer = new win.DataTransfer();
      transfer.items.add(new win.File([data], name, { type: 'application/pdf' }));
      const input = $('#pages-panel input[type="file"]');
      input.files = transfer.files;
      input.dispatchEvent(new win.Event('change'));
    },
    async save() {
      let saved = null;
      win.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (d) => { saved = d; }, close: async () => {} }) });
      $('#save').click();
      await until(() => !$('#save-confirm').disabled, 'vorbereitet');
      $('#save-confirm').click();
      await until(() => !$('#save-sheet').open, 'Blatt zu');
      return new Uint8Array(saved);
    },
  };
  try {
    if (open) {
      $('#pages').click();
      await wait(250); // die Anzeige passt sich an die neue Breite an
    }
    await body(a);
  } finally {
    app.remove();
  }
}

async function titles(bytes) {
  const { pdf } = await openPdf(bytes);
  try {
    return await Promise.all(Array.from({ length: pdf.numPages }, async (_, i) => {
      const content = await (await pdf.getPage(i + 1)).getTextContent();
      return content.items.find((item) => item.str.trim())?.str.replace(' Zeile 1', '') ?? '';
    }));
  } finally {
    await pdf.destroy();
  }
}

const drawn = (a) => a.all('#pages-panel canvas').filter((canvas) => canvas.width > 0).length;

test('Knopf „Seiten“ öffnet und schliesst die Übersicht mit Miniaturen', async () => {
  await withPages(async (a) => {
    assertEqual([a.$('#pages').disabled, a.$('#pages-panel').hidden], [false, true]);
    a.$('#pages').click();
    assertEqual([a.$('#pages-panel').hidden, a.rows().length, a.$('#pages').getAttribute('aria-expanded')], [false, 3, 'true']);
    assertEqual(a.rows().map((li) => li.querySelector('.page-number').textContent), ['1', '2', '3']);
    assertEqual(a.order(), a.shown());
    await until(() => drawn(a) === 3, 'Miniaturen');
    assert(Math.abs(a.thumb(0).querySelector('canvas').getBoundingClientRect().width - 120) <= 1, 'Breite');
    assertEqual(a.rows().map((li) => li.getAttribute('aria-current')), ['true', null, null]);
    // Am Mac eine Leiste links neben den Seiten.
    const [panel, viewer] = [a.$('#pages-panel'), a.$('#viewer')].map((el) => el.getBoundingClientRect());
    assert(panel.left === 0 && panel.right <= viewer.left + 1 && viewer.width > 600, 'nicht daneben');
    a.$('#pages-panel .pages-close').click();
    assertEqual([a.$('#pages-panel').hidden, a.rows().length], [true, 0]);
  }, { open: false });
});

test('Drehen wirkt sofort in beiden Ansichten, je ein Schritt', async () => {
  await withPages(async (a) => {
    const wide = (el) => el.getBoundingClientRect().width > el.getBoundingClientRect().height;
    const canvas = () => a.thumb(0).querySelector('canvas');
    await until(() => canvas().width > 0, 'Miniatur');
    a.act(0, 'right').click();
    assert(wide(a.sheets()[0]), 'Seite nicht quer');
    await until(() => canvas().width > canvas().height, 'Miniatur quer');
    a.act(0, 'left').click();
    assert(!wide(a.sheets()[0]), 'nicht zurück');
    a.undo();
    assert(wide(a.sheets()[0]), 'Rückgängig');
    a.undo();
    assertEqual([wide(a.sheets()[0]), a.canUndo()], [false, false]);
  });
});

test('Löschen und Rückgängig stellt Seite samt Markierung wieder her', async () => {
  await withPages(async (a) => {
    a.$('[data-tool="mark"]').click();
    const box = a.sheets()[1].getBoundingClientRect();
    a.hand.tap([box.left + 100, box.top + 40]);
    const marks = () => a.all('#viewer .overlay .element').length;
    assertEqual(marks(), 1);
    a.act(1, 'delete').click();
    assertEqual([a.rows().length, a.sheets().length, marks()], [2, 2, 0]);
    a.undo();
    assertEqual([a.rows().length, marks(), a.order()], [3, 1, a.shown()]);
  }, { size: { width: 1000, height: 1700 } });
});

test('Die letzte Seite lässt sich nicht löschen', async () => {
  await withPages(async (a) => {
    assertEqual(a.status(), '');
    a.act(0, 'delete').click();
    const button = a.act(0, 'delete');
    assertEqual([a.rows().length, button.disabled, button.title, a.status()], [1, true, MSG.LAST_PAGE, MSG.LAST_PAGE]);
    assertEqual(MSG.LAST_PAGE, 'Die letzte Seite lässt sich nicht löschen.');
    a.undo();
    assertEqual([a.act(0, 'delete').disabled, a.status()], [false, '']);
  }, { pages: 2 });
});

test('Nach oben und nach unten; gespeichert in dieser Reihenfolge', async () => {
  await withPages(async (a) => {
    assertEqual([a.act(0, 'up').disabled, a.act(2, 'down').disabled], [true, true]);
    const [p1, p2, p3] = a.order();
    a.act(2, 'up').focus();
    a.act(2, 'up').click();
    assertEqual([a.order(), a.shown()], [[p1, p3, p2], [p1, p3, p2]]);
    assert(a.doc.activeElement === a.act(1, 'up'), 'Fokus wandert nicht mit');
    a.act(0, 'down').click();
    assertEqual(a.order(), [p3, p1, p2]);
    assertEqual(a.rows().map((li) => li.querySelector('.page-number').textContent), ['1', '2', '3']);
    assertEqual(await titles(await a.save()), ['Seite 3', 'Seite 1', 'Seite 2']);
  });
});

test('Ziehen mit der Maus sortiert um, ein Schritt', async () => {
  await withPages(async (a) => {
    const [p1, p2, p3] = a.order();
    const from = a.middle(a.thumb(0));
    const to = a.middle(a.thumb(2));
    a.hand.drag(from, [to[0], to[1] + 10]);
    assertEqual([a.order(), a.shown()], [[p2, p3, p1], [p2, p3, p1]]);
    assertEqual(a.all('#pages-panel .dragged').length, 0);
    a.undo();
    assertEqual([a.order(), a.canUndo()], [[p1, p2, p3], false]);
  });
});

test('Finger: wischen sortiert nicht, langes Drücken schon', async () => {
  await withPages(async (a) => {
    const [p1, p2, p3] = a.order();
    const from = a.middle(a.thumb(0));
    const to = a.middle(a.thumb(1));
    a.hand.drag(from, [to[0], to[1] + 10]);
    assertEqual(a.order(), [p1, p2, p3]);
    a.hand.down(from);
    await wait(500);
    a.hand.move([to[0], to[1] + 10]).up([to[0], to[1] + 10]);
    assertEqual(a.order(), [p2, p1, p3]);
  }, { pointerType: 'touch' });
});

test('Abgebrochenes Ziehen lässt die Reihenfolge stehen', async () => {
  await withPages(async (a) => {
    const order = a.order();
    const to = a.middle(a.thumb(2));
    a.hand.down(a.middle(a.thumb(0))).move(to).cancel(to);
    assertEqual([a.order(), a.all('#pages-panel .dragged').length, a.canUndo()], [order, 0, false]);
  });
});

test('Miniatur antippen springt zur Seite', async () => {
  await withPages(async (a) => {
    a.thumb(2).click();
    const offset = () => a.sheets()[2].getBoundingClientRect().top - a.$('#viewer').getBoundingClientRect().top;
    assert(Math.abs(offset() - 8) <= 1, `${offset()}`);
    assertEqual([a.$('#pages-panel').hidden, a.rows()[2].getAttribute('aria-current')], [false, 'true']);
  });
});

test('iPhone: Blatt über die ganze Fläche, Tippflächen 44 px, Antippen schliesst', async () => {
  await withPages(async (a) => {
    const panel = a.$('#pages-panel').getBoundingClientRect();
    assertEqual([panel.left, panel.top, panel.width, panel.height], [0, 0, 390, 844]);
    for (const button of a.all('#pages-panel button')) {
      const box = button.getBoundingClientRect();
      assert(box.width >= 44 && box.height >= 44 && box.left >= 0 && box.right <= 390,
        `${button.getAttribute('aria-label') ?? button.textContent}: ${box.left} ${box.width}×${box.height}`);
    }
    const list = a.$('#pages-panel .pages-list');
    assert(list.scrollWidth <= list.clientWidth, 'waagrecht zu breit');
    a.act(0, 'delete').click();
    a.$('#pages-panel .pages-undo').click();
    assertEqual(a.rows().length, 3);
    a.thumb(1).click();
    assertEqual(a.$('#pages-panel').hidden, true);
    const top = a.sheets()[1].getBoundingClientRect().top - a.$('#viewer').getBoundingClientRect().top;
    assert(Math.abs(top - 8) <= 1, `${top}`);
  }, { size: PHONE });
});

test('200 Seiten: nur Sichtbares wird gezeichnet, Schliessen gibt alles frei', async () => {
  await withPages(async (a) => {
    await until(() => drawn(a) > 2, 'erste Miniaturen');
    await wait(300);
    assert(drawn(a) < 30, `${drawn(a)} gezeichnet`);
    const first = a.thumb(0).querySelector('canvas');
    const list = a.$('#pages-panel .pages-list');
    list.scrollTop = list.scrollHeight;
    await until(() => a.thumb(199).querySelector('canvas').width > 0, 'letzte Miniatur');
    await until(() => first.width === 0, 'erste freigegeben');
    assert(drawn(a) < 30, `${drawn(a)} gezeichnet`);
    const all = a.all('#pages-panel canvas');
    a.$('#pages').click();
    await wait(100);
    assertEqual(all.filter((canvas) => canvas.width > 0).length, 0);
  }, { pages: 200 });
});

test('PDF anhängen: hinter die gewählte Seite, ein Schritt, Formular nur für d1', async () => {
  await withPages(async (a) => {
    const [p1, p2] = a.order();
    const inputs = () => a.all('#viewer .formLayer input, #viewer .formLayer textarea').length;
    await until(() => inputs() > 0, 'Felder');
    const before = inputs();
    a.thumb(0).click();
    await a.append(await makeFormPdf());
    await until(() => a.rows().length === 4, 'angehängt');
    const order = a.order();
    assertEqual([order[0], order[3], a.shown()], [p1, p2, order]);
    assertEqual([inputs(), a.status()], [before, '']);
    await until(() => a.thumb(1).querySelector('canvas').width > 0, 'Miniatur');
    const bytes = await a.save();
    assertEqual((await titles(bytes)).length, 4);
    a.undo();
    assertEqual([a.order(), a.canUndo()], [[p1, p2], false]);
  }, { bytes: await makeFormPdf() });
});

test('Anhängen: kein PDF, leer oder geschützt: Meldung, Dokument unverändert', async () => {
  await withPages(async (a) => {
    for (const [data, message] of [
      [new TextEncoder().encode('kein PDF'), MSG.NOT_PDF],
      [new Uint8Array(0), MSG.NOT_PDF],
      [(await makeTextPdf(2)).slice(0, 300), MSG.NOT_PDF],
      [await makeOwnerProtectedPdf(), MSG.PROTECTED],
      [await makeHeaderlessPdf(), MSG.UNSAVABLE],
      [await makeMiscountedPdf(), MSG.UNSAVABLE],
    ]) {
      await a.append(data);
      await until(() => a.status() === message, message);
      assertEqual([a.rows().length, a.canUndo()], [3, false]);
    }
    await a.append(await makeTextPdf(1));
    await until(() => a.rows().length === 4, 'geht weiterhin');
    assertEqual(a.status(), '');
  });
});

test('Anderes PDF öffnen: Übersicht ist zu und zeigt danach die neuen Seiten', async () => {
  await withPages(async (a) => {
    const old = a.order();
    const transfer = new a.win.DataTransfer();
    transfer.items.add(new a.win.File([await makeTextPdf(2)], 'c.pdf', { type: 'application/pdf' }));
    const input = a.$('#file');
    input.files = transfer.files;
    input.dispatchEvent(new a.win.Event('change'));
    await until(() => a.$('#filename').textContent === 'c.pdf', 'geöffnet');
    assertEqual([a.$('#pages-panel').hidden, a.rows().length], [true, 0]);
    a.$('#pages').click();
    assertEqual([a.rows().length, old.length], [2, 3]);
    a.act(0, 'right').click();
    assertEqual([a.rows().length, a.canUndo()], [2, true]);
  });
});

const top = (a, pageId) => (a.$(`#viewer .page[data-page-id="${pageId}"]`).getBoundingClientRect().top
  - a.$('#viewer').getBoundingClientRect().top);
const within = (value, expected) => assert(Math.abs(value - expected) <= 2, `${value} statt ${expected}`);

test('Die aktuelle Seite bleibt stehen, wenn davor gelöscht oder umsortiert wird', async () => {
  await withPages(async (a) => {
    const [, p2, p3] = a.order();
    a.thumb(2).click();
    a.$('#viewer').scrollTop += 100;
    const before = top(a, p3);
    a.act(0, 'delete').click();
    within(top(a, p3), before);
    a.act(0, 'down').click(); // p2 hinter p3
    assertEqual(a.order()[0], p3);
    within(top(a, p3), before);
    a.undo();
    within(top(a, p3), before);
    assertEqual(a.order()[0], p2);
  }, { pages: 4 });
});

test('Wird die aktuelle Seite gelöscht, steht ihre Nachbarin da', async () => {
  await withPages(async (a) => {
    const [, , p3, p4] = a.order();
    a.thumb(2).click();
    a.$('#viewer').scrollTop += 100;
    a.act(2, 'delete').click();
    within(top(a, p4), 8);
    assert(!a.order().includes(p3), 'nicht gelöscht');
  }, { pages: 5 });
});

test('Eingepasst folgt die Anzeige dem Drehen, selbst gezoomt nicht', async () => {
  await withPages(async (a) => {
    const viewer = a.$('#viewer');
    const width = () => a.sheets()[0].getBoundingClientRect().width;
    const fits = () => within(width(), viewer.clientWidth - 16);
    fits();
    a.act(0, 'right').click();
    fits();
    a.$('#pages-panel .pages-undo').click();
    fits();
    a.$('#pages-panel .pages-close').click();
    await wait(200);
    a.$('#zoom-in').click();
    const zoom = a.$('#zoom-level').textContent;
    a.$('#pages').click();
    await wait(200);
    a.act(0, 'right').click();
    assertEqual(a.$('#zoom-level').textContent, zoom);
  });
});

test('iPhone: gedrehte Seite passt in die Breite', async () => {
  await withPages(async (a) => {
    a.act(0, 'right').click();
    within(a.sheets()[0].getBoundingClientRect().width, a.$('#viewer').clientWidth - 16);
  }, { size: PHONE });
});

const message = (a) => (a.$('#message').hidden ? '' : a.$('#message-text').textContent);

test('Schliessen bricht das Anhängen nicht ab; Meldung in der Hauptansicht', async () => {
  await withPages(async (a) => {
    await a.append(await makeTextPdf(2));
    a.$('#pages').click();
    await until(() => a.sheets().length === 5, 'angehängt');
    await until(() => message(a) === MSG.APPENDED, 'Meldung');
    a.$('#pages').click();
    assertEqual([a.rows().length, a.status()], [5, '']);
    await a.append(new TextEncoder().encode('kein PDF'));
    a.$('#pages').click();
    await until(() => message(a) === MSG.NOT_PDF, 'Fehler');
    assertEqual(a.sheets().length, 5);
  });
});

test('Während des Anhängens wieder geöffnet: Stand und Ergebnis in der Übersicht', async () => {
  await withPages(async (a) => {
    await a.append(await makeTextPdf(30));
    a.$('#pages').click();
    a.$('#pages').click();
    assertEqual([a.status(), a.$('#pages-panel .pages-append').disabled], [MSG.PREPARING, true]);
    await until(() => a.rows().length === 33, 'angehängt');
    await until(() => a.status() === '', 'fertig');
    assertEqual([a.$('#pages-panel .pages-append').disabled, message(a)], [false, '']);
  });
});

test('Anderes PDF während des Anhängens: dort kommt nichts an', async () => {
  await withPages(async (a) => {
    // Nie ein blockierender Dialog; gefragt werden darf hier ohnehin nicht.
    let asked = 0;
    a.win.confirm = () => { asked += 1; return true; };
    // Das Anhängen bleibt beim Lesen der Datei stehen, bis das andere PDF offen ist:
    // so hängt der Test nicht davon ab, welches der beiden schneller ist.
    let resume;
    const opened = new Promise((resolve) => { resume = resolve; });
    const read = a.win.File.prototype.arrayBuffer;
    a.win.File.prototype.arrayBuffer = async function arrayBuffer() {
      if (this.name === 'b.pdf') await opened;
      return read.call(this);
    };
    await a.append(await makeTextPdf(30));
    assertEqual(a.status(), MSG.PREPARING);
    const transfer = new a.win.DataTransfer();
    transfer.items.add(new a.win.File([await makeTextPdf(2)], 'c.pdf', { type: 'application/pdf' }));
    a.$('#file').files = transfer.files;
    a.$('#file').dispatchEvent(new a.win.Event('change'));
    await until(() => a.$('#filename').textContent === 'c.pdf', 'geöffnet');
    assertEqual([a.sheets().length, asked], [2, 0]);
    resume(); // jetzt läuft das Anhängen weiter – ins Leere
    await wait(1000);
    assertEqual([a.sheets().length, message(a), asked], [2, '', 0]);
  });
});

for (const width of [390, 1000]) {
  test(`Hoch- und Querformat gemischt, ${width} px: Seite 1 beim Öffnen ganz sichtbar, Querseite erreichbar`, async () => {
    await withPages(async (a) => {
      await wait(300); // auch nach dem ersten Anpassen an die Breite
      assert(fullyInWidth(a, 0), 'Seite 1 abgeschnitten');
      const [tall, wide] = a.sheets().map((el) => el.getBoundingClientRect());
      assert(wide.width > tall.width * 1.3, 'Seite 2 ist nicht breiter');
      assert(Math.abs(a.middle(a.sheets()[0])[0] - a.middle(a.sheets()[1])[0]) < 1, 'nicht auf derselben Mitte');
      const viewer = a.$('#viewer');
      const view = viewer.getBoundingClientRect();
      viewer.scrollLeft = 0;
      assert(a.sheets()[1].getBoundingClientRect().left >= view.left, 'linker Rand unerreichbar');
      viewer.scrollLeft = viewer.scrollWidth;
      assert(a.sheets()[1].getBoundingClientRect().right <= view.left + viewer.clientWidth + 0.5, 'rechter Rand unerreichbar');
      // „An Breite“ holt die Seite zurück, auch wenn die Vergrösserung schon stimmt.
      a.$('#zoom-fit').click();
      assert(fullyInWidth(a, 0), 'nach „An Breite“ abgeschnitten');
    }, { bytes: await makeMixedPdf(), size: { width, height: 844 }, open: false });
  });
}

test('Querformat angehängt: die Hochformat-Seite bleibt ganz sichtbar', async () => {
  await withPages(async (a) => {
    await a.append(await makeMixedPdf());
    await until(() => a.sheets().length === 3, 'angehängt');
    await wait(300);
    assert(fullyInWidth(a, 0), 'Seite 1 abgeschnitten');
  }, { pages: 1 });
});

// --- Mehrere Seiten markieren ---

const choose = (a) => a.$('#pages-panel .pages-select');
const many = (a, name) => a.$(`#pages-panel [data-many="${name}"]`);
const picked = (a) => a.rows().map((li) => li.classList.contains('picked'));

test('Auswählen: Antippen markiert, statt zu springen; die Leiste zählt mit', async () => {
  await withPages(async (a) => {
    assertEqual([a.$('.pages-bulk'), choose(a).textContent], [null, 'Auswählen']);
    choose(a).click();
    assertEqual([choose(a).textContent, a.$('.pages-count').textContent, many(a, 'delete').disabled], ['Fertig', '0 markiert', true]);
    a.thumb(0).click();
    a.thumb(2).click();
    assertEqual([picked(a), a.$('.pages-count').textContent, a.$('#pages-panel').hidden], [[true, false, true], '2 markiert', false]);
    a.thumb(0).click();
    assertEqual(picked(a), [false, false, true]);
    // Alle: dann lässt sich nicht löschen, eine Seite muss bleiben.
    a.$('.pages-all').click();
    assertEqual([picked(a), many(a, 'delete').disabled, many(a, 'delete').title, a.$('.pages-all').textContent],
      [[true, true, true], true, MSG.KEEP_ONE, 'Keine']);
    choose(a).click();
    assertEqual([a.$('.pages-bulk'), picked(a)], [null, [false, false, false]]);
  });
});

test('Markierte löschen und drehen: je ein Rückgängig-Schritt', async () => {
  await withPages(async (a) => {
    const before = a.order();
    choose(a).click();
    a.thumb(1).click();
    a.thumb(3).click();
    many(a, 'delete').click();
    assertEqual([a.order(), a.shown(), a.$('.pages-count').textContent], [[before[0], before[2], before[4]], a.order(), '0 markiert']);
    a.undo();
    assertEqual([a.order(), a.canUndo()], [before, false]);
    const wide = (el) => el.getBoundingClientRect().width > el.getBoundingClientRect().height;
    a.thumb(0).click();
    a.thumb(2).click();
    many(a, 'right').click();
    assertEqual(a.sheets().map(wide), [true, false, true, false, false]);
    a.undo();
    assertEqual([a.sheets().map(wide), a.canUndo()], [[false, false, false, false, false], false]);
  }, { pages: 5 });
});

test('Markierte verschieben sich als Block; am Rand bleiben sie stehen', async () => {
  await withPages(async (a) => {
    const [p1, p2, p3, p4] = a.order();
    choose(a).click();
    a.thumb(1).click();
    a.thumb(2).click();
    many(a, 'up').click();
    assertEqual(a.order(), [p2, p3, p1, p4]);
    many(a, 'up').click();
    assertEqual(a.order(), [p2, p3, p1, p4]);
    many(a, 'down').click();
    many(a, 'down').click();
    assertEqual([a.order(), picked(a)], [[p1, p4, p2, p3], [false, false, true, true]]);
  }, { pages: 4 });
});

test('Am Mac: Befehlstaste markiert einzeln, Umschalttaste einen Bereich', async () => {
  await withPages(async (a) => {
    const click = (i, keys) => a.thumb(i).dispatchEvent(new a.win.MouseEvent('click', { bubbles: true, ...keys }));
    click(1, { metaKey: true });
    assertEqual([choose(a).textContent, picked(a)], ['Fertig', [false, true, false, false, false]]);
    click(4, { shiftKey: true });
    assertEqual(picked(a), [false, true, true, true, true]);
    a.win.dispatchEvent(new a.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assertEqual([a.$('#pages-panel').hidden, choose(a).textContent], [false, 'Auswählen']);
  }, { pages: 5 });
});

test('iPhone: beim Auswählen sind alle Knöpfe 44 px gross und im Bild', async () => {
  await withPages(async (a) => {
    choose(a).click();
    a.thumb(0).click();
    assertEqual(a.$('#pages-panel').hidden, false);
    for (const button of a.all('#pages-panel .pages-header button, #pages-panel .pages-bulk button')) {
      const box = button.getBoundingClientRect();
      assert(box.width >= 44 && box.height >= 44 && box.left >= 0 && box.right <= 390,
        `${button.getAttribute('aria-label')}: ${box.left} ${box.width}×${box.height}`);
    }
  }, { size: PHONE });
});
