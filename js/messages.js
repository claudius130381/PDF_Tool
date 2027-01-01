// Alle deutschen Meldungstexte an einem Ort. NOT_PDF, PASSWORD, XFA und
// PROTECTED heissen wie die Fehlercodes von openPdf.
export const MSG = {
  NOT_PDF: 'Diese Datei ist kein lesbares PDF.',
  PASSWORD: 'Dieses PDF ist passwortgeschützt. Das kann die App noch nicht.',
  XFA: 'Dieses Formular nutzt ein altes Adobe-Format (XFA) und kann hier nicht ausgefüllt werden.',
  PROTECTED: 'Dieses PDF ist geschützt und kann hier nicht bearbeitet werden.',
  SAVE_FAILED: 'Speichern nicht möglich. Das Dokument bleibt offen.',
  CHAR_REPLACED: 'Einige Sonderzeichen liessen sich nicht speichern und wurden durch ? ersetzt.',
  PREPARING: 'Wird vorbereitet …',
  TAP_AGAIN: 'Bitte nochmals auf „Speichern“ tippen.',
  DOWNLOADED: 'Als Download gespeichert: ', // gefolgt vom Dateinamen
  SIGNATURE_LATER: 'Unterschrift folgt.',
  FIELD_NOT_SAVED: 'Dieses Feld konnte nicht gespeichert werden: ', // gefolgt vom Namen in „“
  FORM_NOT_SAVED: 'Die Formularfelder konnten nicht gespeichert werden. Alles andere ist gespeichert.',
  NOT_FLATTENED: 'Einige Formularfelder liessen sich nicht endgültig einbetten und bleiben änderbar.',
  DISCARD: 'Die ungespeicherten Änderungen gehen verloren. Trotzdem ein anderes PDF öffnen?',
};
