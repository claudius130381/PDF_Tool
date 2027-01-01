// Liest Formularwerte eines exportierten PDFs mit pdf-lib zurück.
import {
  PDFDocument, PDFTextField, PDFCheckBox, PDFRadioGroup,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const formOf = async (bytes) => (await PDFDocument.load(bytes.slice(), { updateMetadata: false })).getForm();

// Text, true/false, Name der Option bzw. gespeicherter Wert der Auswahl.
export async function fieldValue(bytes, name) {
  const field = (await formOf(bytes)).getField(name);
  if (field instanceof PDFTextField) return field.getText() ?? '';
  if (field instanceof PDFCheckBox) return field.isChecked();
  if (field instanceof PDFRadioGroup) return field.getSelected() ?? '';
  return field.acroField.getValues()[0]?.decodeText() ?? '';
}

export const formNames = async (bytes) => (await formOf(bytes)).getFields().map((field) => field.getName());
