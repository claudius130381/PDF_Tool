// Dateiname und Ablegen der fertigen Datei.

const PDF = 'application/pdf';

// Gespeichert wird immer als neue Datei <Name>-bearbeitet.pdf.
export function outputName(name) {
  const base = name.replace(/\.pdf$/i, '');
  return `${base.replace(/-bearbeitet$/, '') || 'Dokument'}-bearbeitet.pdf`;
}

function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Erst später freigeben: Safari liest die Datei nicht sofort.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

const browser = () => ({
  showSaveFilePicker: window.showSaveFilePicker?.bind(window),
  canShare: navigator.canShare?.bind(navigator),
  share: navigator.share?.bind(navigator),
  download,
});

const aborted = (error) => error.name === 'AbortError';
// Der Browser verlangt einen frischen Klick; der ist nach langem Export verfallen.
const refused = (error) => error.name === 'NotAllowedError' || error.name === 'SecurityError';

async function write(handle, bytes) {
  const writable = await handle.createWritable();
  try {
    await writable.write(bytes);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

// Liefert 'saved' | 'shared' | 'downloaded' | 'cancelled'.
// env nur für Tests: die Fähigkeiten des Browsers.
export async function saveBytes(bytes, name, env = browser()) {
  if (env.showSaveFilePicker) {
    let handle = null;
    try {
      handle = await env.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: 'PDF', accept: { [PDF]: ['.pdf'] } }],
      });
    } catch (error) {
      if (aborted(error)) return 'cancelled';
      if (!refused(error)) throw error;
    }
    if (handle) {
      await write(handle, bytes);
      return 'saved';
    }
  }
  const file = new File([bytes], name, { type: PDF });
  if (env.share && env.canShare?.({ files: [file] })) {
    try {
      await env.share({ files: [file] });
      return 'shared';
    } catch (error) {
      if (aborted(error)) return 'cancelled';
      if (!refused(error)) throw error;
    }
  }
  env.download(file, name);
  return 'downloaded';
}
