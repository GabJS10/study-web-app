"use client";

// Visor de PDF con subrayado (fase 5) sobre react-pdf (pdf.js). Solo se dibujan las páginas visibles y las cercanas;
// las demás son un hueco del mismo tamaño. La capa de subrayado es nuestra: rectángulos en 0..1 de la página
// (no dependen del zoom), un botón accesible por subrayado y los menús de color. Se carga solo en el cliente.
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import type { Highlight, HighlightColor, HighlightLabels, HighlightPosition, Id } from "@/lib/api-types";
import { clipToPage, toPosition } from "@/lib/highlight-geometry";
import { COLOR_BG } from "@/lib/highlight-colors";
import { colocar, MARGEN_ANCHO } from "./colocar";
import { ColorMenu } from "./menus";
import type { Lugar } from "./posicion";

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

/** `offset`: punto dentro de la página. `desvio`: ir a mirar algo (una cita, un enlace…), que no es seguir leyendo. */
export type Jump = { page?: number; offset?: number; highlightId?: string; desvio?: boolean; n: number };
export type Theme = "light" | "sepia" | "dark";

// Colores de pdf.js por tema (pageColors). Constantes: un objeto nuevo en cada render redibujaría todas las páginas.
const PAGE_COLORS: Record<Theme, { background: string; foreground: string } | undefined> = {
  light: undefined,
  sepia: { background: "#f1e6cf", foreground: "#3a2e22" },
  dark: { background: "#1c1916", foreground: "#edeae4" },
};
// Mismos tonos que --paper y --read-ink del tema oscuro (app/globals.css).
const PAGE_BG: Record<Theme, string> = { light: "bg-white", sepia: "bg-[#f1e6cf]", dark: "bg-[#1c1916]" };

export type PdfViewProps = {
  url: string;
  highlights: Highlight[];
  labels: HighlightLabels;
  scale: string; // "page-width" (= 1) o un factor sobre el ancho disponible
  theme?: Theme;
  jump: Jump;
  onReady: (pages: number) => void;
  onPage: (page: number) => void;
  /** Dónde está la lectura; `desvio`: se llegó con un salto que no es leer. */
  onLugar?: (l: Lugar, desvio: boolean) => void;
  onCreate: (position: HighlightPosition, text: string, color: HighlightColor) => Promise<Highlight | null>;
  onColor: (h: Highlight, color: HighlightColor) => void;
  onDelete: (h: Highlight) => void;
  onNote?: (h: Highlight) => void;
  onLink?: (h: Highlight) => void;
  /** Aviso para el lector (p. ej. una selección de demasiadas páginas). */
  onAviso?: (msg: string) => void;
  /** Opciones con IA del subrayado (fase 6): Explicar, Flashcard, Preguntar. `hs`: todos los de una selección de varias páginas. */
  aiActions?: { label: string; run: (h: Highlight, hs?: Highlight[]) => void }[];
  /** El subrayado elegido: va enmarcado y su tarjeta queda junto a su línea. */
  selected?: Id | null;
  onSelect?: (id: Id) => void;
  /** Notas al margen, en el orden del documento. Cerrado se oculta sin desmontar: no se pierde lo que hace la IA. */
  margen?: { abierto: boolean; tarjetas: { h: Highlight; node: React.ReactNode }[] };
  fallback?: React.ReactNode; // enlace para abrir el PDF de otra forma si pdf.js no puede
};

const GAP = 16; // px entre páginas y a los lados
const NEAR = "150% 0px"; // se dibujan las páginas a menos de 1,5 pantallas de distancia
const FAR = "400% 0px"; // y se desmontan solo a más de 4: ir y volver no las dibuja otra vez
const ALTAS_MS = 150; // las páginas que entran se montan como mucho cada tanto: al volar por el scroll no se dibujan
const MARGEN = 8; // px entre el menú y el borde del visor
const ANCHO_MS = 260; // la ventana se da por quieta tras esto sin cambios de tamaño
const MAX_PAGINAS = 20; // páginas de una selección: un subrayado por página (MAX_SELECTION en lib/highlights.ts)
type Parte = { position: HighlightPosition; text: string };
// above: dónde terminaría el menú si se abre encima (si no cabe debajo).
type Menu = { x: number; y: number; above: number } & ({ kind: "selection"; parts: Parte[] } | { kind: "highlight"; h: Highlight });

export default function PdfView(p: PdfViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState(0);
  const [ratios, setRatios] = useState<number[]>([]); // alto / ancho de cada página
  const [boxWidth, setBoxWidth] = useState(0);
  const [ventana, setVentana] = useState(() => window.innerWidth); // ver «Dos anchos», abajo
  const [near, setNear] = useState<Set<number>>(() => new Set([1]));
  const [menu, setMenu] = useState<Menu | null>(null);
  const [opener, setOpener] = useState<HTMLElement | null>(null); // dónde estaba el foco al abrir el menú: vuelve ahí al cerrarlo
  const applied = useRef(-1); // último salto aplicado: al reaparecer (caché de Next) no se repite
  // Cada carga del documento vuelve a montar sus páginas (p. ej. al reaparecer de la caché de Next), aunque sean
  // las mismas: los observadores se registran otra vez sobre los elementos nuevos.
  const [loads, setLoads] = useState(0);
  // Página del último salto y el scroll en que quedó: si el scroll no se movió, la página es esa aunque no llegue
  // arriba (páginas bajas, o el final del documento, donde el scroll no da para más).
  const pinned = useRef<{ page: number; top: number } | null>(null);
  // Mientras se selecciona (y hasta soltar la selección) no se desmonta ninguna página: si se desmontara la del comienzo,
  // el navegador perdería la selección entera al arrastrar por varias páginas.
  // Fija con una selección dentro del visor (de ratón o teclado) y con el botón pulsado: al pulsar, el navegador colapsa
  // la selección antes de que empiece el arrastre.
  const [fija, setFija] = useState(false);
  const pulsado = useRef(false);
  useEffect(() => {
    const cambia = () => {
      const s = getSelection();
      const dentro = !!s && !s.isCollapsed && s.rangeCount > 0 && !!box.current?.contains(s.getRangeAt(0).commonAncestorContainer);
      setFija(dentro || pulsado.current);
    };
    const alSoltar = () => ((pulsado.current = false), cambia());
    document.addEventListener("selectionchange", cambia);
    window.addEventListener("mouseup", alSoltar);
    return () => (document.removeEventListener("selectionchange", cambia), window.removeEventListener("mouseup", alSoltar));
  }, []);

  const theme = p.theme ?? "light";
  const margen = p.margen?.abierto ? MARGEN_ANCHO : 0;
  const width = Math.max(200, (boxWidth - margen - 2 * GAP) * (Number(p.scale) || 1));
  const dibujo = Math.max(width, (ventana - 2 * GAP) * (Number(p.scale) || 1)); // ancho al que se dibujan
  const pageEl = (n: number) => box.current?.querySelector<HTMLElement>(`[data-page="${n}"]`) ?? null;

  // Dos anchos. El del visor (boxWidth) cambia al abrir o cerrar la barra lateral o el panel: las páginas solo se
  // escalan con CSS, al momento y sin redibujar. Las páginas se dibujan al ancho de la ventana (lo más ancho que
  // puede quedar el visor): react-pdf oculta cada página mientras la redibuja, y eso era un parpadeo. La ventana
  // solo cuenta su tamaño final (ANCHO_MS sin cambios), y un cambio de menos de 1 px no cuenta.
  useEffect(() => {
    const el = box.current!;
    let t: ReturnType<typeof setTimeout> | undefined;
    const medir = () => {
      setBoxWidth((w) => (Math.abs(w - el.clientWidth) < 1 ? w : el.clientWidth));
      clearTimeout(t);
      t = setTimeout(() => setVentana((w) => (Math.abs(w - window.innerWidth) < 1 ? w : window.innerWidth)), ANCHO_MS);
    };
    const ro = new ResizeObserver(medir);
    medir();
    ro.observe(el);
    window.addEventListener("resize", medir);
    return () => (clearTimeout(t), ro.disconnect(), window.removeEventListener("resize", medir));
  }, []);

  // Qué páginas se dibujan, con histéresis: entran a menos de NEAR y salen a más de FAR. Las altas se juntan y se
  // aplican cada ALTAS_MS, solo para las que siguen cerca en ese momento.
  useEffect(() => {
    if (!pages) return;
    const cerca = new Set<number>(); // dentro de NEAR según el último aviso
    let t: ReturnType<typeof setTimeout> | undefined;
    const altas = () => {
      t = undefined;
      setNear((s) => ([...cerca].every((k) => s.has(k)) ? s : new Set([...s, ...cerca])));
    };
    const num = (e: IntersectionObserverEntry) => Number((e.target as HTMLElement).dataset.page);
    const entra = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) cerca.add(num(e));
          else cerca.delete(num(e));
        }
        t ??= setTimeout(altas, ALTAS_MS);
      },
      { root: box.current, rootMargin: NEAR },
    );
    const sale = new IntersectionObserver(
      (entries) => {
        if (fija) return; // al soltar la selección el efecto se rehace y los observadores nuevos descargan lo lejano
        const fuera = entries.filter((e) => !e.isIntersecting).map(num);
        if (fuera.length) setNear((s) => (fuera.some((k) => s.has(k)) ? new Set([...s].filter((k) => !fuera.includes(k))) : s));
      },
      { root: box.current, rootMargin: FAR },
    );
    box.current!.querySelectorAll("[data-page]").forEach((el) => (entra.observe(el), sale.observe(el)));
    return () => {
      entra.disconnect();
      sale.disconnect();
      clearTimeout(t);
    };
  }, [pages, loads, fija]);

  // Notas al margen: cada tarjeta a la altura de su subrayado. Se recolocan en cada render y cuando una cambia de alto
  // (al abrirla, al escribir una nota o mientras responde la IA). Sin páginas (cargando o con error) van en lista.
  // Antes que el efecto del scroll de abajo: una tarjeta en su sitio viejo alarga el documento y lo movería de página.
  const columna = useRef<HTMLElement>(null);
  const tarjetas = p.margen?.tarjetas ?? [];
  const acomodar = () => {
    if (!margen || !columna.current) return;
    const tops = [0]; // dónde empieza cada página: el hueco y las anteriores
    for (let n = 0; n < pages; n++) tops.push(tops[n] + GAP + width * ratios[n]);
    const ys = tarjetas.map(({ h }) => (pages ? (tops[h.page_number - 1] ?? 0) + GAP + h.position.boundingRect.y1 * width * (ratios[h.page_number - 1] ?? 0) - 8 : 0));
    const els = [...columna.current.querySelectorAll<HTMLElement>(":scope > [data-tarjeta]")];
    const alturas = colocar(ys, els.map((el) => el.offsetHeight), tarjetas.findIndex(({ h }) => h.id === p.selected));
    els.forEach((el, i) => (el.style.top = `${alturas[i]}px`));
  };
  useLayoutEffect(acomodar);
  const alCambiarDeAlto = useEffectEvent(acomodar);
  const ids = tarjetas.map(({ h }) => h.id).join();
  useEffect(() => {
    if (!ids) return;
    const ro = new ResizeObserver(() => alCambiarDeAlto());
    columna.current?.querySelectorAll(":scope > [data-tarjeta]").forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [ids]);

  // Al cambiar el ancho (zoom, ventana) las páginas crecen o se achican: se conserva el mismo punto del documento.
  // Fracción del alto de las páginas, sin contar las tarjetas que sobresalen por debajo de la última.
  const frac = useRef(0);
  const hojas = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current && hojas.current) box.current.scrollTop = frac.current * hojas.current.offsetHeight;
  }, [width]);

  // Saltos: a una página (?page=) o a un subrayado (?h= o clic en el panel). Espera a conocer el ancho real.
  useEffect(() => {
    if (!pages || !boxWidth || !box.current) return;
    if (applied.current === p.jump.n) {
      // El PDF se cargó otra vez (al volver de la caché) y el scroll quedó arriba: se vuelve al mismo punto.
      box.current.scrollTop = frac.current * (hojas.current?.offsetHeight ?? 0);
      return;
    }
    const h = p.jump.highlightId ? p.highlights.find((x) => x.id === p.jump.highlightId) : undefined;
    const n = h?.page_number ?? p.jump.page;
    const el = n ? pageEl(Math.min(Math.max(1, n), pages)) : null;
    if (!el) return;
    box.current.scrollTop = el.offsetTop - GAP + (h ? h.position.boundingRect.y1 * el.offsetHeight - 40 : (p.jump.offset ?? 0) * el.offsetHeight);
    pinned.current = { page: Number(el.dataset.page), top: box.current.scrollTop };
    onScroll(!!p.jump.desvio); // ya, sin esperar al evento de scroll (a veces no llega): guarda la posición y la página del contador
    applied.current = p.jump.n;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- el salto se aplica cuando cambia su contador o al cargar (también al recargar el PDF al volver de la caché: antes no hay páginas)
  }, [p.jump.n, pages, loads, boxWidth > 0]);

  function onScroll(desvio = false) {
    const b = box.current;
    if (!b) return; // puede llegar un scroll con el visor ya desmontado u oculto
    setMenu(null);
    const hojasEl = [...b.querySelectorAll<HTMLElement>("[data-page]")];
    if (!hojasEl.length) return; // el PDF se está cargando otra vez: el scroll a cero no es del lector
    frac.current = b.scrollTop / (hojas.current?.offsetHeight || 1);
    let current = 1;
    if (pinned.current && Math.abs(b.scrollTop - pinned.current.top) < 1) current = pinned.current.page;
    else {
      pinned.current = null;
      const top = b.scrollTop + b.clientHeight / 3;
      for (const el of hojasEl) if (el.offsetTop <= top) current = Number(el.dataset.page);
      // Al fondo del todo es la última, aunque sea baja y no llegue a ese tercio: si no, el libro nunca se terminaría.
      if (b.scrollTop > 0 && b.scrollTop + b.clientHeight >= b.scrollHeight - 2) current = hojasEl.length;
    }
    p.onPage(current);
    const el = hojasEl[current - 1];
    const offset = (b.scrollTop - el.offsetTop + GAP) / (el.offsetHeight || 1);
    p.onLugar?.({ page: current, offset: Math.min(1, Math.max(-1, Math.round(offset * 1e4) / 1e4)) }, desvio);
  }

  // Al soltar una selección: rectángulos normalizados de cada página que toca (un subrayado por página) y menú de colores.
  function onSelectEnd() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return setFija(false);
    const range = sel.getRangeAt(0);
    const visor = box.current;
    if (!visor) return;
    const tocadas = [...visor.querySelectorAll<HTMLElement>("[data-page]")].filter((el) => range.intersectsNode(el));
    if (tocadas.length > MAX_PAGINAS) return p.onAviso?.(`Selecciona como mucho ${MAX_PAGINAS} páginas a la vez.`);
    // Una página tocada sin capa de texto (pasó volando sin dibujarse) dejaría la selección incompleta: mejor no seguir.
    if (tocadas.some((el) => !el.querySelector(".textLayer")))
      return p.onAviso?.("Parte de la selección aún no se ha dibujado: espera un momento y selecciona otra vez.");
    const partes = tocadas.flatMap((el) => {
      const clipped = clipToPage(range, el); // página sin texto (en blanco o una imagen): no cuenta
      if (!clipped) return [];
      const pr = el.getBoundingClientRect();
      const position = toPosition([...clipped.getClientRects()], pr, Number(el.dataset.page));
      const text = clipped.toString().replace(/\s+/g, " ").trim().slice(0, 10000);
      return text && position.rects.length ? [{ position, text, pr }] : [];
    });
    if (!partes.length) return;
    // El menú, junto al final de la selección: la última página que toca.
    const { position, pr } = partes.at(-1)!;
    const b = visor.getBoundingClientRect();
    const last = position.rects.at(-1)!;
    const top = pr.top - b.top + visor.scrollTop;
    open({
      kind: "selection",
      parts: partes.map(({ position, text }) => ({ position, text })),
      x: pr.left - b.left + visor.scrollLeft + last.x1 * pr.width,
      y: top + last.y2 * pr.height + 6,
      above: top + position.rects[0].y1 * pr.height - 6,
    });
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
    const r = h.position.boundingRect;
    p.onSelect?.(h.id);
    open({ kind: "highlight", h, x: el.offsetLeft + r.x1 * el.offsetWidth, y: el.offsetTop + r.y2 * el.offsetHeight + 6, above: el.offsetTop + r.y1 * el.offsetHeight - 6 });
  }

  // El menú siempre entero dentro de lo visible: se corre hacia dentro en los bordes y, si no cabe debajo, va encima.
  const menuBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const m = menuBox.current;
    const b = box.current;
    if (!m || !b || !menu) return;
    const ancho = b.clientWidth - margen;
    m.style.maxWidth = `${ancho - 2 * MARGEN}px`;
    const left = Math.min(menu.x, b.scrollLeft + ancho - m.offsetWidth - MARGEN);
    m.style.left = `${Math.max(b.scrollLeft + MARGEN, left)}px`;
    const below = menu.y + m.offsetHeight <= b.scrollTop + b.clientHeight - MARGEN;
    m.style.top = `${below ? menu.y : Math.max(b.scrollTop + MARGEN, menu.above - m.offsetHeight)}px`;
  }, [menu, margen]);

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
  // Un subrayado por página, en orden; si uno falla (el lector ya muestra el error) no se sigue.
  const subrayar = async (m: Extract<Menu, { kind: "selection" }>, color: HighlightColor) => {
    const hs: Highlight[] = [];
    for (const q of m.parts) {
      const h = await p.onCreate(q.position, q.text, color);
      if (!h) break;
      hs.push(h);
    }
    return hs;
  };
  const fromSelection = (m: Extract<Menu, { kind: "selection" }>, label: string, f?: (h: Highlight, hs: Highlight[]) => void) =>
    f && {
      label,
      onClick: async () => {
        close();
        const hs = await subrayar(m, "yellow");
        // Solo con la selección entera: con una parte, la IA trabajaría sobre otro texto (lo creado queda guardado).
        if (hs.length === m.parts.length) f(hs[0], hs);
      },
    };

  return (
    <div
      ref={box}
      onScroll={() => onScroll()}
      onMouseDown={() => ((pulsado.current = true), setFija(true))}
      onMouseUp={onSelectEnd}
      onClick={onClick}
      className="absolute inset-0 overflow-auto"
    >
      <div className="flex w-max min-w-full">
      {/* El teclado solo aquí: Escape dentro de una nota al margen no es del menú del visor. */}
      <div ref={hojas} className="flex-1" onKeyUp={(e) => (e.key === "Escape" ? close() : e.shiftKey && onSelectEnd())}>
      {/* suspense={false}: con Suspense (lo que hace react-pdf por defecto) cada página nueva suspendía y el límite
          de dynamic() ocultaba todo el visor un instante (el parpadeo, y el scroll se cortaba), y un PDF que no carga
          rompía la ruta en vez de mostrar `error`. */}
      <Document
        file={p.url}
        options={PDF_OPTIONS}
        suspense={false}
        loading={<p className="p-6 text-muted">Cargando PDF…</p>}
        error={
          <div className="flex flex-col gap-2 p-6">
            <p role="alert" className="text-err">No se pudo abrir el PDF. Si el archivo se perdió, súbelo otra vez.</p>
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
          setLoads((n) => n + 1);
          p.onReady(doc.numPages);
        }}
        // pb-20: la última franja de la página sube por encima de la barra flotante de página (reader.tsx).
        className="relative flex flex-col items-center-safe pb-20"
      >
        {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
          <div
            key={n}
            data-page={n}
            aria-label={`Página ${n}`}
            role="region"
            className={`relative shadow-sm ${PAGE_BG[theme]}`}
            style={{ width, height: width * (ratios[n - 1] ?? 1.3), marginTop: GAP }}
          >
            {near.has(n) && (
              <div className="origin-top-left" style={{ width: dibujo, transform: `scale(${width / dibujo})` }}>
              <Page
                pageNumber={n}
                width={dibujo}
                renderAnnotationLayer={false}
                suspense={false}
                pageColors={PAGE_COLORS[theme]}
                loading=""
                error={<p className="p-4 text-sm text-muted">No se pudo dibujar esta página.</p>}
                onLoadSuccess={(pg) => {
                  const r = pg.originalHeight / pg.originalWidth;
                  if (Math.abs(r - (ratios[n - 1] ?? 0)) > 1e-3) setRatios((rs) => rs.map((x, j) => (j === n - 1 ? r : x)));
                }}
              />
              </div>
            )}
            {p.highlights
              .filter((h) => h.page_number === n)
              .map((h) => (
                <div key={h.id}>
                  {h.position.rects.map((q, i) => (
                    <div
                      key={i}
                      aria-hidden
                      // Multiply sobre fondo oscuro no se ve: ahí el color va con transparencia.
                      className={`pointer-events-none absolute opacity-45 ${theme === "dark" ? "mix-blend-screen" : "mix-blend-multiply"} ${COLOR_BG[h.color]}`}
                      style={{ left: `${q.x1 * 100}%`, top: `${q.y1 * 100}%`, width: `${(q.x2 - q.x1) * 100}%`, height: `${(q.y2 - q.y1) * 100}%` }}
                    />
                  ))}
                  {/* El contorno va aparte: dentro de la marca heredaría su transparencia. */}
                  {p.selected === h.id &&
                    h.position.rects.map((q, i) => (
                      <div
                        key={i}
                        aria-hidden
                        className="pointer-events-none absolute outline-2 outline-accent"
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
          <div ref={menuBox} className="absolute z-30" style={{ left: menu.x, top: menu.y }} onMouseUp={(e) => e.stopPropagation()}>
            {menu.kind === "selection" ? (
              <ColorMenu
                label="Subrayar la selección"
                labels={p.labels}
                onPick={(c) => {
                  close();
                  void subrayar(menu, c);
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
      {/* Dentro del mismo scroll que las páginas, y pegada a la derecha si el zoom las ensancha. Pulsar en ella suelta
          la selección del PDF: si no, al soltar el ratón se abriría el menú de subrayar. */}
      {p.margen && (
        <aside
          ref={columna}
          id="lector-margen"
          hidden={!p.margen.abierto}
          aria-label="Notas al margen"
          onMouseDown={() => window.getSelection()?.removeAllRanges()}
          style={{ width: MARGEN_ANCHO }}
          className="sticky right-0 z-10 shrink-0 bg-app"
        >
          {tarjetas.length ? (
            tarjetas.map(({ h, node }) => (
              <div key={h.id} data-tarjeta className={`absolute right-3 left-1 ${p.selected === h.id ? "z-10" : ""}`}>
                {node}
              </div>
            ))
          ) : (
            <p className="sticky top-4 py-4 pr-4 pl-2 text-sm text-muted">Selecciona texto en el PDF para subrayarlo.</p>
          )}
        </aside>
      )}
      </div>
    </div>
  );
}
