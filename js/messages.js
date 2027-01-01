// Alle deutschen Meldungstexte an einem Ort. NOT_PDF, PASSWORD, XFA,
// PROTECTED und UNSAVABLE heissen wie die Fehlercodes von openPdf.
export const MSG = {
  NOT_PDF: 'Diese Datei ist kein lesbares PDF.',
  PASSWORD: 'Dieses PDF ist passwortgeschützt. Das kann die App noch nicht.',
  XFA: 'Dieses Formular nutzt ein altes Adobe-Format (XFA) und kann hier nicht ausgefüllt werden.',
  PROTECTED: 'Dieses PDF ist geschützt und kann hier nicht bearbeitet werden.',
  UNSAVABLE: 'Dieses PDF lässt sich zwar anzeigen, aber nicht speichern. Deshalb wird es hier nicht geöffnet.',
  OPEN_FAILED: 'Dieses PDF lässt sich hier nicht anzeigen.',
  PAGE_FAILED: 'Diese Seite lässt sich gerade nicht anzeigen. In der Datei ist sie weiterhin enthalten.',
  PAGES_LOST: 'Speichern nicht möglich: Nicht alle Seiten liessen sich übernehmen. Das Dokument bleibt offen.',
  CONTENT_MAY_REMAIN: 'Ein Seiteninhalt liess sich nicht lesen. Inhalte gelöschter Seiten können noch in der Datei stecken.',
  APPENDED: 'PDF angehängt.',
  LAST_PAGE: 'Die letzte Seite lässt sich nicht löschen.',
  SAVE_FAILED: 'Speichern nicht möglich. Das Dokument bleibt offen.',
  CHAR_REPLACED: 'Einige Sonderzeichen liessen sich nicht speichern und wurden durch ? ersetzt.',
  PREPARING: 'Wird vorbereitet …',
  TAP_AGAIN: 'Bitte nochmals auf „Speichern“ tippen.',
  DOWNLOADED: 'Als Download gespeichert: ', // gefolgt vom Dateinamen
  SIGNATURE_PLACE: 'Auf die Seite tippen, um die Unterschrift zu platzieren.',
  SIGNATURE_NOT_KEPT: 'Die Unterschrift liess sich auf diesem Gerät nicht merken. Platzieren geht trotzdem.',
  SIGNATURE_NOT_READ: 'Gemerkte Unterschriften lassen sich gerade nicht lesen. Neu zeichnen geht trotzdem.',
  SIGNATURE_NOT_DELETED: 'Die Unterschrift liess sich nicht löschen.',
  FIELD_NOT_SAVED: 'Dieses Feld konnte nicht gespeichert werden: ', // gefolgt vom Namen in „“
  FORM_NOT_SAVED: 'Die Formularfelder konnten nicht gespeichert werden. Alles andere ist gespeichert.',
  NOT_FLATTENED: 'Einige Formularfelder liessen sich nicht endgültig einbetten und bleiben änderbar.',
  // names: die Dateien, in der Reihenfolge der Auswahl.
  PHOTO_FAILED: (n, names = []) => `${n} Datei(en) liessen sich nicht als Bild lesen und wurden ausgelassen${names.length > 0 ? `: ${names.join(', ')}` : '.'}`,
  PHOTO_READING: (n, total) => `Fotos werden gelesen … ${n} von ${total}`,
  PHOTO_STEP: (n, total) => `Foto ${n} von ${total} …`,
  PHOTO_HEAVY: 'So viele grosse Fotos brauchen viel Speicher, auf dem iPhone kann die App beim Speichern abstürzen. „Mittel“ ist hier sicherer.',
  PHOTO_PAGES: 'Seiten werden erstellt …',
  PHOTO_NOT_INSERTED: 'Die Fotos liessen sich nicht einfügen. Mit weniger Fotos oder kleinerer Qualität nochmals versuchen.',
  DRAFT_FOUND: (when) => `Letzten Arbeitsstand von ${when} wiederherstellen?`,
  DRAFT_FAILED: 'Der Arbeitsstand ist zu gross für die automatische Sicherung. Bitte regelmässig speichern.',
  DRAFT_UNAVAILABLE: 'Der Arbeitsstand lässt sich gerade nicht automatisch sichern. Bitte regelmässig speichern.',
  // Diese drei stehen im Band, solange sie gelten.
  DRAFT_OTHER_TAB: 'Die App ist noch in einem anderen Tab offen. Hier wird nicht automatisch gesichert, bitte regelmässig speichern.',
  DRAFT_WAITING: 'Bis dahin wird das offene Dokument nicht automatisch gesichert.',
  DRAFT_DAMAGED: 'Der letzte Arbeitsstand lässt sich nicht wiederherstellen.',
  DRAFT_DROPPED: (n) => (n === 1
    ? 'Ein Element aus dem letzten Arbeitsstand liess sich nicht wiederherstellen.'
    : `${n} Elemente aus dem letzten Arbeitsstand liessen sich nicht wiederherstellen.`),
  DRAFT_NOT_READ: 'Das hat nicht geklappt, der Arbeitsstand ist noch da. Bitte nochmals versuchen oder die App neu laden.',
  DRAFT_NOT_CHECKED: 'Ob es einen früheren Arbeitsstand gibt, lässt sich gerade nicht feststellen. Die App versucht es weiter.',
  UPDATE_READY: 'Neue Version verfügbar',
  UPDATE_UNSAVED: 'Das offene Dokument ist noch nicht gespeichert. Trotzdem neu laden?',
  DISCARD: 'Die ungespeicherten Änderungen gehen verloren. Trotzdem ein anderes PDF öffnen?',
};
