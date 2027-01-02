// Bemerkung in der echten App (Rahmen).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { inApp } from './shapes-driver.js';

const PHONE = { width: 390, height: 844, pointerType: 'touch' };

const field = (a) => a.$('.note-bubble textarea');
const type = (a, value) => {
  field(a).value = value;
  field(a).dispatchEvent(new a.win.Event('input', { bubbles: true }));
};
const button = (a, label) => a.all('.note-bubble button').find((b) => b.textContent === label);
// Ohne die Kopfzeile «Datum Uhrzeit · Ersteller» einer neuen Bemerkung.
const body = (text) => text.replace(/^\d\d\.\d\d\.\d{4} \d\d:\d\d[^\r\n]*[\r\n]/, '');
const done = (a) => button(a, 'Fertig').click();

test('Tippen setzt das Symbol und öffnet die Sprechblase; Fertig ist ein Schritt', async () => {
  await inApp(async (a) => {
    a.tool('note');
    a.hand.tap(a.at(200, 600));
    assert(field(a), 'keine Sprechblase');
    assertEqual(a.doc.activeElement, field(a));
    assert(a.$('.overlay .note-preview'), 'kein Symbol');
    assertEqual([a.elements().length, a.canUndo()], [0, false]);
    type(a, 'Bitte prüfen: Öffnung 2 ✓\nDanke');
    done(a);
    assertEqual([field(a), a.$('.note-preview'), a.elements().length], [null, null, 1]);
    const [annot] = await a.annots();
    assertEqual([annot.Subtype, body(annot.Contents)], ['Text', 'Bitte prüfen: Öffnung 2 ✓\rDanke']);
    // Der Tipp ist die Mitte des Symbols.
    assertClose(annot.Rect, [190, 590, 210, 610], 1);
    a.undo();
    assertEqual([a.elements().length, a.canUndo()], [0, false]);
  });
});

test('Leer geschlossen: keine Bemerkung, kein Schritt', async () => {
  await inApp(async (a) => {
    a.tool('note');
    a.hand.tap(a.at(200, 600));
    type(a, '   \n ');
    done(a);
    assertEqual([field(a), a.$('.note-preview'), a.elements().length, a.canUndo()], [null, null, 0, false]);
  });
});

test('Antippen daneben übernimmt und setzt keine neue; Antippen des Symbols öffnet sie wieder', async () => {
  await inApp(async (a) => {
    a.tool('note');
    a.hand.tap(a.at(200, 600));
    type(a, 'eins');
    a.hand.tap(a.at(450, 150));
    assertEqual([field(a), a.elements().length], [null, 1]);
    a.hand.tap(a.at(200, 600));
    assertEqual([body(field(a).value), a.elements().length], ['eins', 1]);
    type(a, 'zwei');
    done(a);
    assertEqual((await a.annots()).map((x) => body(x.Contents)), ['zwei']);
    a.undo();
    assertEqual((await a.annots()).map((x) => body(x.Contents)), ['eins']);
  });
});

test('Mit der Hand: Antippen öffnet, Ziehen verschiebt, geleert oder „Löschen“ entfernt', async () => {
  await inApp(async (a) => {
    a.tool('note');
    a.hand.tap(a.at(200, 600));
    type(a, 'eins');
    done(a);
    a.tool('hand');
    a.hand.tap(a.at(200, 600));
    assertEqual([body(field(a).value), a.selected()], ['eins', false]);
    done(a);
    a.hand.drag(a.at(200, 600), a.at(300, 500));
    assertEqual(field(a), null);
    assertEqual(a.all('.overlay [data-corner]').length, 0);
    assertClose((await a.annots())[0].Rect, [290, 490, 310, 510], 1);
    a.hand.tap(a.at(300, 500));
    type(a, '');
    done(a);
    assertEqual(a.elements().length, 0);
    a.undo();
    assertEqual(a.elements().length, 1);
    a.hand.tap(a.at(300, 500));
    button(a, 'Löschen').click();
    assertEqual([field(a), a.elements().length], [null, 0]);
    a.undo();
    assertEqual((await a.annots()).map((x) => body(x.Contents)), ['eins']);
  });
});

test('Löschen bei einer neuen Bemerkung, Escape, Werkzeugwechsel und Speichern', async () => {
  await inApp(async (a) => {
    a.tool('note');
    a.hand.tap(a.at(200, 700));
    type(a, 'weg');
    button(a, 'Löschen').click();
    assertEqual([field(a), a.elements().length, a.canUndo()], [null, 0, false]);
    a.hand.tap(a.at(200, 600));
    type(a, 'Escape');
    field(a).dispatchEvent(new a.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assertEqual([field(a), a.elements().length], [null, 1]);
    a.hand.tap(a.at(200, 500));
    type(a, 'Wechsel');
    a.tool('hand');
    assertEqual([field(a), a.elements().length], [null, 2]);
    a.tool('note');
    a.hand.tap(a.at(200, 400));
    type(a, 'Speichern');
    assertEqual((await a.annots()).map((x) => body(x.Contents)), ['Escape', 'Wechsel', 'Speichern']);
  });
});

test('Gedrehte Seite: das Symbol steht am Bildschirm aufrecht unter dem Finger', async () => {
  await inApp(async (a) => {
    a.tool('note');
    a.hand.tap(a.at(200, 600));
    type(a, 'quer');
    done(a);
    const icon = a.elements()[0].querySelector('.bounds').getBoundingClientRect();
    const [x, y] = a.at(200, 600);
    assertClose([icon.left + icon.width / 2, icon.top + icon.height / 2], [x, y], 1);
    // Anker der Anmerkung (oben links im Benutzerraum) = oben links am Bildschirm.
    const [annot] = await a.annots();
    const [ax, ay] = a.at(annot.Rect[0], annot.Rect[3]);
    assertClose([ax, ay], [icon.left, icon.top], 1);
  }, { rotation: 90 });
});

test('Telefon: 16 px Schrift, Knöpfe 44 px, Blase ganz auf der Seite, auch am Rand', async () => {
  await inApp(async (a) => {
    a.tool('note');
    for (const at of [[590, 838], [5, 5], [590, 5]]) {
      a.hand.tap(a.at(...at));
      const page = a.pageBox();
      const bubble = a.$('.note-bubble').getBoundingClientRect();
      assert(bubble.left >= page.left - 0.5 && bubble.right <= page.right + 0.5, `waagrecht ${at}`);
      assert(bubble.top >= page.top - 0.5 && bubble.bottom <= page.bottom + 0.5, `senkrecht ${at}`);
      assert(parseFloat(a.win.getComputedStyle(field(a)).fontSize) >= 16, 'Schrift zu klein');
      for (const node of a.all('.note-bubble button')) {
        const box = node.getBoundingClientRect();
        assert(box.width >= 44 && box.height >= 44, `${node.textContent}: ${box.width}×${box.height}`);
      }
      done(a);
    }
    // Das Symbol bleibt auf der Seite.
    a.hand.tap(a.at(592, 3));
    type(a, 'Ecke');
    done(a);
    assertClose((await a.annots())[0].Rect, [575, 0, 595, 20], 0.5);
  }, PHONE);
});

test('Nach dem Zoomen sitzt die offene Blase samt Symbol noch an ihrer Stelle', async () => {
  await inApp(async (a) => {
    a.tool('note');
    a.hand.tap(a.at(200, 600));
    const gap = () => {
      const icon = a.$('.note-preview .bounds').getBoundingClientRect();
      const [x, y] = a.at(190, 610);
      return [icon.left - x, icon.top - y];
    };
    assertClose(gap(), [0, 0], 1);
    a.$('#zoom-in').click();
    assert(field(a), 'Blase zu');
    assertClose(gap(), [0, 0], 1);
  });
});

test('Neue Bemerkung beginnt mit Datum, Uhrzeit und Ersteller; der Name ist beim nächsten Mal vorgeschlagen', async () => {
  await inApp(async (a) => {
    a.win.localStorage.removeItem('pdfwerk-ersteller');
    a.tool('note');
    a.hand.tap(a.at(200, 600));
    const author = () => a.$('.note-bubble .note-author');
    assertEqual(author().value, '');
    author().value = 'M. Muster';
    type(a, 'Riss prüfen');
    done(a);
    const [annot] = await a.annots();
    assert(/^\d\d\.\d\d\.\d{4} \d\d:\d\d · M\. Muster\rRiss prüfen$/.test(annot.Contents), annot.Contents);
    assertEqual(annot.T, 'M. Muster');
    a.hand.tap(a.at(400, 300));
    assertEqual(author().value, 'M. Muster');
    a.win.localStorage.removeItem('pdfwerk-ersteller');
  });
});
