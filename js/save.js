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
// Dialog und Teilen verlangen einen frischen Klick. Verweigert der Browser,
// wird nicht heimlich heruntergeladen: der Aufrufer lässt nochmals tippen.
function rethrow(error) {
  if (error.name !== 'NotAllowedError' && error.name !== 'SecurityError') throw error;
  throw Object.assign(new Error(`REFUSED: ${error.message}`, { cause: error }), { code: 'REFUSED' });
}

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
// Der Weg, der ohne frischen Klick geht; auch als Ausweg nach Verweigerung.
export async function downloadBytes(bytes, name) {
  download(new File([bytes], name, { type: PDF }), name);
  return 'downloaded';
}

// Wirft mit code 'REFUSED', wenn Dialog oder Teilen verweigert werden.
// env nur für Tests: die Fähigkeiten des Browsers.
export async function saveBytes(bytes, name, env = browser()) {
  if (env.showSaveFilePicker) {
    let handle;
    try {
      handle = await env.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: 'PDF', accept: { [PDF]: ['.pdf'] } }],
      });
    } catch (error) {
      if (aborted(error)) return 'cancelled';
      rethrow(error);
    }
    await write(handle, bytes);
    return 'saved';
  }
  const file = new File([bytes], name, { type: PDF });
  if (env.share && env.canShare?.({ files: [file] })) {
    try {
      await env.share({ files: [file] });
      return 'shared';
    } catch (error) {
      if (aborted(error)) return 'cancelled';
      rethrow(error);
    }
  }
  env.download(file, name);
  return 'downloaded';
}
