// Leuchtstift, Unterstreichen, Durchstreichen: über Text ziehen markiert ihn;
// wo unter dem Anfang keiner steht (Scan, Zeichnung), entsteht ein Balken
// bzw. eine Linie vom Start zum Ende.
import { newId } from '../model.js';
import { svg, cssColor } from '../svg.js';
import { textSegments, textQuads, bandQuad } from '../textgeometry.js';
import { markupLine, MARKUP_LINE_WIDTH } from '../export/elements.js';

export { rectsToQuads, mergeLineRects } from '../textgeometry.js';

const BAND_HEIGHT = 14; // pt
// Wo der Balken zur Ziehstrecke liegt: die Linie soll auf ihr liegen.
const ANCHOR = { highlight: 'middle', underline: 'bottom', strike: 'middle' };
const COLORS = { highlight: [1, 0.92, 0.23], underline: [0.85, 0, 0], strike: [0.85, 0, 0] };
const SLACK = { mouse: 3, touch: 10, pen: 4 }; // px neben dem Text zählt noch
const MOVED = { mouse: 4, touch: 8, pen: 4 }; // px, darunter ist es ein Antippen
// Am Bildschirm leicht durchscheinend: der Text bleibt auch lesbar, wo ein
// Browser die Ebene nicht mit der Seite mischt.
const SCREEN_OPACITY = 0.6;
const FINGER = 44; // px

const pairs = (quad, map) => [0, 2, 4, 6].map((i) => map([quad[i], quad[i + 1]]));

function drawMarkup(el, transform) {
  const color = cssColor(el.color);
  const onScreen = (points) => points.map((point) => transform.toScreen(point));
  const polygon = (quad, attrs) => {
    const [tl, tr, bl, br] = pairs(quad, (point) => transform.toScreen(point));
    return svg('polygon', { points: [tl, tr, br, bl].join(' '), ...attrs });
  };
  const shapes = el.quads.map((quad) => {
    if (el.type === 'highlight') {
      const shape = polygon(quad, { fill: color, 'fill-opacity': SCREEN_OPACITY });
      shape.style.mixBlendMode = 'multiply';
      return shape;
    }
    const [[x1, y1], [x2, y2]] = onScreen(markupLine(el.type, quad));
    return svg('line', { x1, y1, x2, y2, stroke: color, 'stroke-width': MARKUP_LINE_WIDTH * transform.scale });
  });
  // Schräg hilft die vergrösserte Fläche um den Umriss nicht: dort bekommt die
  // Form selbst einen breiten unsichtbaren Rand.
  const hits = el.quads.map((quad) => {
    const [tl, tr, bl] = pairs(quad, (point) => transform.toScreen(point));
    const slanted = Math.abs(tr[0] - tl[0]) > 0.5 && Math.abs(tr[1] - tl[1]) > 0.5;
    const edge = Math.max(0, FINGER - Math.hypot(bl[0] - tl[0], bl[1] - tl[1]));
    return polygon(quad, slanted ? { stroke: 'transparent', 'stroke-width': edge } : {});
  });
  return svg('g', {}, ...shapes, svg('g', { class: 'hit', fill: 'transparent' }, ...hits));
}

// Liefert je Werkzeug { options, setOption }.
export function createMarkupTools({ viewer, store, overlay, getPdfFor }) {
  const measureContext = document.createElement('canvas').getContext('2d');
  const measure = (text, family) => {
    measureContext.font = `100px ${family || 'sans-serif'}`;
    return measureContext.measureText(text).width;
  };
  const texts = new Map(); // Dokument und Seite -> { segments, loading }
  let gesture = null;

  function textOf(pageId) {
    const { docId, srcIndex } = store.get().pages.find((page) => page.id === pageId);
    const key = `${docId}|${srcIndex}`;
    let entry = texts.get(key);
    if (!entry) {
      entry = { segments: null };
      entry.loading = getPdfFor(docId).pdf.getPage(srcIndex + 1)
        .then((page) => page.getTextContent())
        .then((content) => { entry.segments = textSegments(content, measure); })
        .catch((error) => {
          console.warn(error);
          texts.delete(key); // beim nächsten Mal wieder versuchen
          entry.segments = []; // jetzt ein Balken
        });
      texts.set(key, entry);
    }
    return entry;
  }

  // Liste der Quads für die Geste; from und to sind PDF-Punkte.
  function quadsOf({ type, pageId, from, to, tolerance, moved, text }) {
    const transform = viewer.transformFor(pageId);
    if (!transform) return [];
    const marked = textQuads(text.segments, from, to, tolerance);
    if (marked) return marked;
    const [a, b] = [transform.toScreen(from), transform.toScreen(to)];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < moved) return [];
    const band = bandQuad(a, b, BAND_HEIGHT * transform.scale, ANCHOR[type]);
    return [pairs(band, (point) => transform.toPdf(point)).flat()];
  }

  const elementOf = (drag, quads) => ({
    id: newId('el'), pageId: drag.pageId, type: drag.type, quads, color: drag.color,
  });

  const dropPreview = () => gesture?.preview?.remove();

  function preview() {
    dropPreview();
    if (!gesture.dragged || !gesture.text.segments) return;
    const quads = quadsOf(gesture);
    const layer = viewer.pageElement(gesture.pageId)?.querySelector('svg.overlay');
    if (!layer || quads.length === 0) return;
    gesture.preview = svg('g', { class: 'markup-preview' },
      drawMarkup(elementOf(gesture, quads), viewer.transformFor(gesture.pageId)));
    layer.append(gesture.preview);
  }

  function add(drag) {
    const quads = quadsOf(drag);
    if (quads.length > 0) store.dispatch({ type: 'addElement', element: elementOf(drag, quads) });
  }

  function follow(pt) {
    const transform = viewer.transformFor(gesture.pageId);
    const [a, b] = [transform.toScreen(gesture.from), transform.toScreen(pt)];
    gesture.to = pt;
    if (!gesture.dragged && Math.hypot(b[0] - a[0], b[1] - a[1]) >= gesture.moved) {
      gesture.dragged = true;
      overlay.select(null);
    }
  }

  function tool(type) {
    const options = { color: COLORS[type] };
    // Markierungen gehören zu ihrer Stelle: nicht verschiebbar.
    overlay.registerDrawer(type, drawMarkup, { resizable: false, movable: false });
    overlay.registerTool(type, {
      cursor: 'text',
      onDown(pt, pageId, event, id) {
        const pointer = Object.hasOwn(SLACK, event.pointerType) ? event.pointerType : 'mouse';
        const mine = {
          type,
          pageId,
          id,
          from: pt,
          to: pt,
          color: options.color,
          tolerance: SLACK[pointer] / viewer.transformFor(pageId).scale,
          moved: MOVED[pointer],
          dragged: false,
          text: textOf(pageId),
        };
        gesture = mine;
        mine.text.loading.then(() => { if (gesture === mine) preview(); });
      },
      onMove(pt) {
        follow(pt);
        preview();
      },
      onUp(pt) {
        follow(pt);
        dropPreview();
        const drag = gesture;
        gesture = null;
        if (!drag.dragged) overlay.select(drag.id);
        else if (drag.text.segments) add(drag);
        else drag.text.loading.then(() => add(drag));
      },
      onCancel() {
        dropPreview();
        gesture = null;
      },
    });
    return { options, setOption(key, value) { options[key] = value; } };
  }

  return { highlight: tool('highlight'), underline: tool('underline'), strike: tool('strike') };
}
