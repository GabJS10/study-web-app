"use client";

// Visor de PDF con subrayado (fase 5) sobre react-pdf (pdf.js). Solo se dibujan las páginas visibles y las cercanas;
// las demás son un hueco del mismo tamaño. La capa de subrayado es nuestra: rectángulos en 0..1 de la página
// (no dependen del zoom), un botón accesible por subrayado y los menús de color. Se carga solo en el cliente.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import type { Highlight, HighlightColor, HighlightLabels, HighlightPosition } from "@/lib/api-types";
import { clipToPage, toPosition } from "@/lib/highlight-geometry";
import { COLOR_BG } from "@/lib/highlight-colors";
import { ColorMenu } from "./menus";

// El worker sale del bundle (misma versión que fija react-pdf), sin CDN.
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
// Recursos que pdf.js pide aparte (los copia el postinstall a public/pdfjs). Sin wasm no decodifica JPX ni JBIG2 y los
// PDF escaneados salen en blanco. Constante de módulo: un objeto nuevo en cada render haría que react-pdf recargue el PDF.
const PDF_OPTIONS = {
  wasmUrl: "/pdfjs/wasm/",
  cMapUrl: "/pdfjs/cmaps/",
  standardFontDataUrl: "/pdfjs/standard_fonts/",
  iccUrl: "/pdfjs/iccs/",
};

export type Jump = { page?: number; highlightId?: string; n: number };

export type PdfViewProps = {
  url: string;
  highlights: Highlight[];
  labels: HighlightLabels;
  scale: string; // "page-width" (= 1) o un factor sobre el ancho disponible
  jump: Jump;
  onReady: (pages: number) => void;
  onPage: (page: number) => void;
  onCreate: (position: HighlightPosition, text: string, color: HighlightColor) => Promise<Highlight | null>;
  onColor: (h: Highlight, color: HighlightColor) => void;
  onDelete: (h: Highlight) => void;
  onNote?: (h: Highlight) => void;
  onLink?: (h: Highlight) => void;
  /** Opciones con IA del subrayado (fase 6): Explicar, Flashcard, Preguntar. */
  aiActions?: { label: string; run: (h: Highlight) => void }[];
  fallback?: React.ReactNode; // enlace para abrir el PDF de otra forma si pdf.js no puede
};

const GAP = 16; // px entre páginas y a los lados
const NEAR = "150% 0px"; // se dibujan las páginas a menos de 1,5 pantallas de distancia
type Menu = { x: number; y: number } & ({ kind: "selection"; position: HighlightPosition; text: string } | { kind: "highlight"; h: Highlight });

export default function PdfView(p: PdfViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState(0);
  const [ratios, setRatios] = useState<number[]>([]); // alto / ancho de cada página
  const [boxWidth, setBoxWidth] = useState(0);
  const [near, setNear] = useState<Set<number>>(() => new Set([1]));
  const [menu, setMenu] = useState<Menu | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [opener, setOpener] = useState<HTMLElement | null>(null); // dónde estaba el foco al abrir el menú: vuelve ahí al cerrarlo
  const applied = useRef(-1); // último salto aplicado: al reaparecer (caché de Next) no se repite

  const width = Math.max(200, (boxWidth - 2 * GAP) * (Number(p.scale) || 1));
  const pageEl = (n: number) => box.current?.querySelector<HTMLElement>(`[data-page="${n}"]`) ?? null;

  // Ancho disponible: al cambiar el tamaño de la ventana o del panel lateral.
  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setBoxWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Qué páginas están cerca de la vista: solo esas se dibujan.
  useEffect(() => {
    if (!pages) return;
    const io = new IntersectionObserver(
      (entries) =>
        setNear((s) => {
          const n = new Set(s);
          for (const e of entries) {
            const k = Number((e.target as HTMLElement).dataset.page);
            if (e.isIntersecting) n.add(k);
            else n.delete(k);
          }
          return n;
        }),
      { root: box.current, rootMargin: NEAR },
    );
    box.current!.querySelectorAll("[data-page]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [pages]);

  // Al cambiar el ancho (zoom, ventana) las páginas crecen o se achican: se conserva el mismo punto del documento.
  const frac = useRef(0);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = frac.current * box.current.scrollHeight;
  }, [width]);

  // Saltos: a una página (?page=) o a un subrayado (?h= o clic en el panel). Espera a conocer el ancho real.
  useEffect(() => {
    if (!pages || !boxWidth || !box.current || applied.current === p.jump.n) return;
    const h = p.jump.highlightId ? p.highlights.find((x) => x.id === p.jump.highlightId) : undefined;
    const n = h?.page_number ?? p.jump.page;
    const el = n ? pageEl(Math.min(Math.max(1, n), pages)) : null;
    if (!el) return;
    box.current.scrollTop = el.offsetTop - GAP + (h ? h.position.boundingRect.y1 * el.offsetHeight - 40 : 0);
    onScroll(); // ya, sin esperar al evento de scroll (a veces no llega): guarda la posición y la página del contador
    applied.current = p.jump.n;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- marca el subrayado al que se saltó
    if (h) setFlash(h.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- el salto se aplica cuando cambia su contador o al cargar
  }, [p.jump.n, pages, boxWidth > 0]);

  function onScroll() {
    const b = box.current;
    if (!b) return; // puede llegar un scroll con el visor ya desmontado u oculto
    setMenu(null);
    frac.current = b.scrollTop / b.scrollHeight;
    const top = b.scrollTop + b.clientHeight / 3;
    let current = 1;
    b.querySelectorAll<HTMLElement>("[data-page]").forEach((el) => {
      if (el.offsetTop <= top) current = Number(el.dataset.page);
    });
    p.onPage(current);
  }

  // Al soltar una selección dentro de una página: rectángulos normalizados y menú de colores.
  function onSelectEnd() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const start = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest<HTMLElement>("[data-page]");
    if (!start || !box.current?.contains(start)) return;
    // Solo el texto de la página donde empieza (rectángulos y texto): una selección que cruza a otra se corta ahí.
    const clipped = clipToPage(range, start);
    if (!clipped) return;
    const pr = start.getBoundingClientRect();
    const position = toPosition([...clipped.getClientRects()], pr, Number(start.dataset.page));
    const text = clipped.toString().replace(/\s+/g, " ").trim().slice(0, 10000);
    if (!text || !position.rects.length) return;
    const b = box.current.getBoundingClientRect();
    const last = position.rects.at(-1)!;
    open({ kind: "selection", position, text, x: pr.left - b.left + box.current.scrollLeft + last.x1 * pr.width, y: pr.top - b.top + box.current.scrollTop + last.y2 * pr.height + 6 });
  }

  function open(m: Menu) {
    setOpener(document.activeElement as HTMLElement | null);
    setMenu(m);
  }

  // Un clic fuera del menú lo cierra (sin mover el foco: el usuario ya eligió dónde hacer clic).
  useEffect(() => {
    if (!menu) return;
    const outside = (e: MouseEvent) => !(e.target as Element).closest?.("[role=toolbar]") && setMenu(null);
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [menu]);

  function openHighlight(h: Highlight, el: HTMLElement) {
    open({ kind: "highlight", h, x: el.offsetLeft + h.position.boundingRect.x1 * el.offsetWidth, y: el.offsetTop + h.position.boundingRect.y2 * el.offsetHeight + 6 });
  }

  // Clic sobre un subrayado (los rectángulos dejan pasar el ratón para que el texto se pueda seguir seleccionando).
  function onClick(e: React.MouseEvent) {
    if (window.getSelection()?.isCollapsed === false) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-page]");
    if (!el || (e.target as HTMLElement).closest("[role=toolbar]")) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const n = Number(el.dataset.page);
    const h = p.highlights.find((h) => h.page_number === n && h.position.rects.some((q) => x >= q.x1 && x <= q.x2 && y >= q.y1 && y <= q.y2));
    if (h) openHighlight(h, el);
  }

  const close = () => {
    setMenu(null);
    window.getSelection()?.removeAllRanges();
    opener?.focus({ preventScroll: true });
  };
  const fromSelection = (m: Extract<Menu, { kind: "selection" }>, label: string, f?: (h: Highlight) => void) =>
    f && {
      label,
      onClick: async () => {
        close();
        const h = await p.onCreate(m.position, m.text, "yellow");
        if (h) f(h);
      },
    };

  return (
    <div
      ref={box}
      onScroll={onScroll}
      onMouseUp={onSelectEnd}
      onKeyUp={(e) => (e.key === "Escape" ? close() : e.shiftKey && onSelectEnd())}
      onClick={onClick}
      className="absolute inset-0 overflow-auto"
    >
      <Document
        file={p.url}
        options={PDF_OPTIONS}
        loading={<p className="p-6 text-muted">Cargando PDF…</p>}
        error={
          <div className="flex flex-col gap-2 p-6">
            <p role="alert" className="text-focus-ink">No se pudo abrir el PDF.</p>
            {p.fallback}
          </div>
        }
        // items-center-safe: con zoom la página desborda solo a la derecha y su borde izquierdo se puede ver.
        onLoadSuccess={async (doc) => {
          // shortcut: todas las páginas toman la proporción de la primera hasta que se dibujan; con tamaños muy
          // distintos el salto a una página lejana puede quedar corrido unos píxeles.
          const vp = (await doc.getPage(1)).getViewport({ scale: 1 });
          setRatios(Array(doc.numPages).fill(vp.height / vp.width));
          setPages(doc.numPages);
          p.onReady(doc.numPages);
        }}
        className="relative flex flex-col items-center-safe"
      >
        {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
          <div
            key={n}
            data-page={n}
            aria-label={`Página ${n}`}
            role="region"
            className="relative bg-white shadow-sm"
            style={{ width, height: width * (ratios[n - 1] ?? 1.3), marginTop: GAP }}
          >
            {near.has(n) && (
              <Page
                pageNumber={n}
                width={width}
                renderAnnotationLayer={false}
                loading=""
                onLoadSuccess={(pg) => {
                  const r = pg.originalHeight / pg.originalWidth;
                  if (Math.abs(r - (ratios[n - 1] ?? 0)) > 1e-3) setRatios((rs) => rs.map((x, j) => (j === n - 1 ? r : x)));
                }}
              />
            )}
            {p.highlights
              .filter((h) => h.page_number === n)
              .map((h) => (
                <div key={h.id}>
                  {h.position.rects.map((q, i) => (
                    <div
                      key={i}
                      aria-hidden
                      className={`pointer-events-none absolute mix-blend-multiply ${COLOR_BG[h.color]} ${flash === h.id ? "outline-2 outline-accent" : ""}`}
                      style={{ left: `${q.x1 * 100}%`, top: `${q.y1 * 100}%`, width: `${(q.x2 - q.x1) * 100}%`, height: `${(q.y2 - q.y1) * 100}%` }}
                    />
                  ))}
                  {/* Para el teclado: el ratón pasa por debajo (el texto sigue seleccionable) y el clic lo resuelve onClick. */}
                  <button
                    type="button"
                    aria-label={`Subrayado ${p.labels[h.color]}: ${h.text}`}
                    onClick={(e) => (e.stopPropagation(), openHighlight(h, e.currentTarget.closest<HTMLElement>("[data-page]")!))}
                    className="pointer-events-none absolute focus-visible:outline-2 focus-visible:outline-accent"
                    style={{
                      left: `${h.position.boundingRect.x1 * 100}%`,
                      top: `${h.position.boundingRect.y1 * 100}%`,
                      width: `${(h.position.boundingRect.x2 - h.position.boundingRect.x1) * 100}%`,
                      height: `${(h.position.boundingRect.y2 - h.position.boundingRect.y1) * 100}%`,
                    }}
                  />
                </div>
              ))}
          </div>
        ))}
        {menu && (
          <div className="absolute z-10" style={{ left: menu.x, top: menu.y }} onMouseUp={(e) => e.stopPropagation()}>
            {menu.kind === "selection" ? (
              <ColorMenu
                label="Subrayar la selección"
                labels={p.labels}
                onPick={(c) => {
                  close();
                  void p.onCreate(menu.position, menu.text, c);
                }}
                extras={[
                  fromSelection(menu, "Nota", p.onNote),
                  fromSelection(menu, "Enlazar a página", p.onLink),
                  ...(p.aiActions ?? []).map((a) => fromSelection(menu, a.label, a.run)),
                ].filter((x) => !!x)}
              />
            ) : (
              <ColorMenu
                label="Subrayado"
                labels={p.labels}
                current={menu.h.color}
                onPick={(c) => {
                  close();
                  p.onColor(menu.h, c);
                }}
                extras={[
                  ...(p.onNote ? [{ label: "Nota", onClick: () => (close(), p.onNote!(menu.h)) }] : []),
                  ...(p.onLink ? [{ label: "Enlazar a página", onClick: () => (close(), p.onLink!(menu.h)) }] : []),
                  ...(p.aiActions ?? []).map((a) => ({ label: a.label, onClick: () => (close(), a.run(menu.h)) })),
                  { label: "Papelera", onClick: () => (close(), p.onDelete(menu.h)) },
                ]}
              />
            )}
          </div>
        )}
      </Document>
    </div>
  );
}
