// De una selección en la capa de texto del PDF a la posición del contrato: rectángulos en coordenadas 0..1 de la
// página (width = height = 1, formato de react-pdf-highlighter), así el subrayado no depende del zoom.
import type { HighlightPosition, HighlightRect } from "./api-types";

type Box = { left: number; top: number; right: number; bottom: number };
type PageBox = { left: number; top: number; width: number; height: number };

const LINE = 0.004; // en fracción de alto de página: trozos con arranque más cercano son la misma línea
const clamp = (n: number) => Math.min(1, Math.max(0, Math.round(n * 1e6) / 1e6));

/** `rects`: Range.getClientRects(); `page`: getBoundingClientRect() de la página donde empieza la selección. */
export function toPosition(rects: Box[], page: PageBox, pageNumber: number): HighlightPosition {
  const lines: HighlightRect[] = [];
  const norm = rects
    // Solo lo que cae dentro de esta página: una selección que cruza a otra se corta en la primera.
    .filter((r) => r.bottom > page.top && r.top < page.top + page.height)
    .map((r) => ({
      x1: clamp((r.left - page.left) / page.width),
      y1: clamp((r.top - page.top) / page.height),
      x2: clamp((r.right - page.left) / page.width),
      y2: clamp((r.bottom - page.top) / page.height),
    }))
    .filter((r) => r.x2 > r.x1 && r.y2 > r.y1)
    .sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1);
  // shortcut: en un PDF a dos columnas, trozos a la misma altura se unen en un rectángulo que cruza el hueco entre
  // columnas; agrupar también por hueco horizontal si aparece en PDFs reales.
  for (const r of norm) {
    const line = lines.find((l) => Math.abs(l.y1 - r.y1) < LINE);
    if (line) Object.assign(line, { x1: Math.min(line.x1, r.x1), y1: Math.min(line.y1, r.y1), x2: Math.max(line.x2, r.x2), y2: Math.max(line.y2, r.y2) });
    else lines.push({ ...r, width: 1, height: 1, pageNumber });
  }
  const boundingRect: HighlightRect = lines.length
    ? {
        x1: Math.min(...lines.map((r) => r.x1)),
        y1: Math.min(...lines.map((r) => r.y1)),
        x2: Math.max(...lines.map((r) => r.x2)),
        y2: Math.max(...lines.map((r) => r.y2)),
        width: 1,
        height: 1,
        pageNumber,
      }
    : { x1: 0, y1: 0, x2: 0, y2: 0, width: 1, height: 1, pageNumber };
  return { pageNumber, boundingRect, rects: lines };
}

/** La selección recortada a la capa de texto de `page` (donde empieza): sin `.endOfContent`, sin los rectángulos ni
 * botones de los subrayados y sin lo que siga en otra página. Sus getClientRects() son solo texto. null si no hay capa. */
export function clipToPage(range: Range, page: HTMLElement): Range | null {
  const layer = page.querySelector(".textLayer");
  if (!layer) return null;
  // Solo los textos que la selección toca: un extremo en un borde entre elementos no la estira a lo que sigue.
  const texts: Text[] = [];
  const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent && range.intersectsNode(n)) texts.push(n as Text);
  if (!texts.length) return null;
  const clipped = range.cloneRange();
  const outside = (n: Node) => !(n instanceof Text && layer.contains(n)); // en un elemento: el borde puede incluir .endOfContent
  if (outside(range.startContainer)) clipped.setStart(texts[0], 0);
  if (outside(range.endContainer)) clipped.setEnd(texts.at(-1)!, texts.at(-1)!.length);
  return clipped;
}
