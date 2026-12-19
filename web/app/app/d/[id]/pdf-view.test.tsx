// @vitest-environment jsdom
// Visor de PDF (fase 5): react-pdf va simulado con 3 páginas; jsdom no mide, así que tamaños y posiciones van fijos.
import { Activity, useEffect, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Highlight } from "@/lib/api-types";
import type { PdfViewProps } from "./pdf-view";

const seen = vi.hoisted(() => ({ doc: {} as Record<string, unknown>, pages: [] as Record<string, unknown>[], reload: () => {} }));
vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} },
  Document: (p: { children: React.ReactNode; onLoadSuccess: (d: unknown) => void; className: string }) => {
    const { children, onLoadSuccess, className } = p;
    seen.doc = p;
    // Una recarga (como al reaparecer de la caché) vuelve a montar las páginas y avisa otra vez con el mismo total.
    const [gen, setGen] = useState(0);
    seen.reload = () => setGen((g) => g + 1);
    useEffect(() => {
      onLoadSuccess({ numPages: 3, getPage: async () => ({ getViewport: () => ({ width: 100, height: 130 }) }) });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [gen]);
    return (
      <div key={gen} className={className}>
        {children}
      </div>
    );
  },
  Page: (p: { pageNumber: number }) => {
    seen.pages.push(p);
    return (
      <div className="textLayer" data-testid={`pagina-${p.pageNumber}`}>
        <span>Texto de prueba</span>
      </div>
    );
  },
}));

const { default: PdfView } = await import("./pdf-view");
const { DEFAULT_LABELS } = await import("@/lib/highlight-colors");

const scrollSets: number[] = [];
const top = new WeakMap<Element, number>();
beforeAll(() => {
  globalThis.ResizeObserver = class {
    constructor(private cb: () => void) {}
    observe() {
      this.cb();
    }
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  globalThis.IntersectionObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
  const def = (k: string, get: (this: HTMLElement) => number, set?: (this: HTMLElement, v: number) => void) =>
    Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get, set });
  def("clientWidth", () => 600);
  def("clientHeight", () => 800);
  def("offsetTop", function () {
    return Number(this.dataset.page ?? 0) * 1000;
  });
  // Páginas de 800 × 1000; el resto (el menú) de 100 × 40.
  def("offsetHeight", function () {
    return this.dataset.page ? 1000 : 40;
  });
  def("offsetWidth", function () {
    return this.dataset.page ? 800 : 100;
  });
  def("offsetLeft", () => 0);
  def("scrollLeft", () => 200);
  def(
    "scrollTop",
    function () {
      return top.get(this) ?? 0;
    },
    function (v) {
      top.set(this, v);
      scrollSets.push(v);
    },
  );
  HTMLElement.prototype.getBoundingClientRect = function () {
    return (this.dataset.page ? { left: -200, top: 0, width: 800, height: 1040 } : { left: 0, top: 0, width: 600, height: 800 }) as DOMRect;
  };
});
beforeEach(() => {
  scrollSets.length = 0;
});
afterEach(cleanup);

const rect = { x1: 0.1, y1: 0.2, x2: 0.5, y2: 0.25, width: 1, height: 1, pageNumber: 2 };
const HL: Highlight = {
  id: "0193f0aa-0000-7000-8000-0000000000e1",
  document_id: "d",
  page_number: 2,
  color: "yellow",
  text: "Costo fijo",
  position: { pageNumber: 2, boundingRect: rect, rects: [rect] },
  created_at: "",
  updated_at: "",
};
const props = (x: Partial<PdfViewProps> = {}): PdfViewProps => ({
  url: "/f.pdf",
  highlights: [HL],
  labels: DEFAULT_LABELS,
  scale: "page-width",
  jump: { n: 0 },
  onReady: () => {},
  onPage: () => {},
  onCreate: async () => null,
  onColor: () => {},
  onDelete: () => {},
  ...x,
});

describe("visor", () => {
  it("al reaparecer (caché de Next con <Activity>) no vuelve a saltar al salto viejo", async () => {
    const p = props({ jump: { page: 2, n: 1 } });
    const { rerender } = render(
      <Activity mode="visible">
        <PdfView {...p} />
      </Activity>,
    );
    await waitFor(() => expect(scrollSets).toContain(2000 - 16));
    const visor = document.querySelector<HTMLElement>(".overflow-auto")!;
    visor.scrollTop = 500; // siguió leyendo en otro sitio
    fireEvent.scroll(visor);
    scrollSets.length = 0;
    rerender(
      <Activity mode="hidden">
        <PdfView {...p} />
      </Activity>,
    );
    rerender(
      <Activity mode="visible">
        <PdfView {...p} />
      </Activity>,
    );
    await act(async () => {});
    expect(scrollSets).not.toContain(2000 - 16);
  });

  it("tras un salto, el contador muestra la página y volver a mostrar el visor no lo devuelve al comienzo (?page= al abrir)", async () => {
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 100000 });
    const onPage = vi.fn();
    const p = props({ jump: { page: 2, n: 0 }, onPage });
    const ui = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <PdfView {...p} />
      </Activity>
    );
    const { rerender } = render(ui("visible"));
    onTestFinished(() => void delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight);
    await waitFor(() => expect(scrollSets).toContain(2000 - 16));
    expect(onPage).toHaveBeenLastCalledWith(2); // el contador de páginas, sin esperar un evento de scroll
    // Sin evento de scroll de por medio: el ajuste por ancho corre otra vez y debe conservar el salto.
    rerender(ui("hidden"));
    rerender(ui("visible"));
    await act(async () => {});
    expect(scrollSets.at(-1)).toBe(2000 - 16);
  });

  it("menú de selección: con desplazamiento horizontal sale junto a la selección; se cierra con un clic fuera", async () => {
    render(<PdfView {...props()} />);
    const texto = await screen.findByText("Texto de prueba");
    const r = document.createRange();
    r.selectNodeContents(texto);
    Range.prototype.getClientRects = () => [{ left: 150, top: 100, right: 300, bottom: 110 }] as unknown as DOMRectList;
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    fireEvent.mouseUp(texto);
    const bar = await screen.findByRole("toolbar", { name: "Subrayar la selección" });
    // x = página (-200) - caja (0) + scrollLeft (200) + x1 (350/800) · 800
    expect((bar.parentElement as HTMLElement).style.left).toBe("350px");
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("menú de un subrayado: el foco entra sin desplazar la vista y al cerrar con Escape vuelve al subrayado", async () => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    render(<PdfView {...props()} />);
    const boton = await screen.findByRole("button", { name: "Subrayado Definición: Costo fijo" });
    boton.focus();
    fireEvent.click(boton);
    const bar = await screen.findByRole("toolbar", { name: "Subrayado" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Definición" }));
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    fireEvent.keyUp(bar, { key: "Escape" });
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(document.activeElement).toBe(boton);
    focus.mockRestore();
  });

  it("el menú no se sale del visor: en el borde derecho se corre hacia dentro y abajo del todo se abre encima", async () => {
    render(<PdfView {...props({ highlights: [] })} />);
    const texto = await screen.findByText("Texto de prueba");
    const r = document.createRange();
    r.selectNodeContents(texto);
    // Página: left -200, ancho 800, alto 1040. Visor: 600 × 800 con scrollLeft 200. Menú: 100 × 40.
    Range.prototype.getClientRects = () => [{ left: 500, top: 780, right: 590, bottom: 790 }] as unknown as DOMRectList;
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    fireEvent.mouseUp(texto);
    const menu = (await screen.findByRole("toolbar", { name: "Subrayar la selección" })).parentElement as HTMLElement;
    expect(menu.style.left).toBe(`${200 + 600 - 100 - 8}px`); // pedía 700: se corre hasta que cabe
    expect(menu.style.top).toBe(`${780 - 6 - 40}px`); // debajo (796 + 40) no cabe en 800: encima de la selección
  });

  it("sin Suspense (react-pdf suspendía cada página y el visor entero parpadeaba) y con los colores del tema", async () => {
    seen.pages.length = 0;
    render(<PdfView {...props({ theme: "sepia" })} />);
    await screen.findByTestId("pagina-1");
    expect(seen.doc.suspense).toBe(false);
    expect(seen.pages.at(-1)).toMatchObject({ suspense: false, pageColors: { background: "#f4ecd8", foreground: "#5b4636" } });
    expect(screen.getByRole("region", { name: "Página 1" }).className).toContain("bg-[#f4ecd8]");
    // Un objeto de colores nuevo en cada render redibujaría todas las páginas: siempre el mismo.
    const antes = seen.pages.at(-1)!.pageColors;
    cleanup();
    render(<PdfView {...props({ theme: "sepia" })} />);
    await screen.findByTestId("pagina-1");
    expect(seen.pages.at(-1)!.pageColors).toBe(antes);
  });

  it("histéresis: entra lo cercano tras una pausa (no lo que pasó volando) y solo se desmonta lo que quedó lejos", async () => {
    type Cb = (es: Partial<IntersectionObserverEntry>[]) => void;
    const io: Record<string, Cb> = {};
    const prev = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      constructor(cb: Cb, o: IntersectionObserverInit) {
        io[o.rootMargin!] = cb;
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
    onTestFinished(() => void (globalThis.IntersectionObserver = prev));
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    render(<PdfView {...props()} />);
    await act(async () => {});
    const page = (n: number) => document.querySelector(`[data-page="${n}"]`)!;
    const e = (n: number, isIntersecting: boolean) => ({ target: page(n), isIntersecting });
    expect(screen.queryByTestId("pagina-1")).not.toBeNull();
    act(() => {
      io["150% 0px"]([e(2, true), e(3, true)]);
      io["150% 0px"]([e(3, false)]); // la 3 ya quedó atrás antes de la pausa
    });
    expect(screen.queryByTestId("pagina-2")).toBeNull(); // todavía no: se espera la pausa
    act(() => void vi.advanceTimersByTime(150));
    expect(screen.queryByTestId("pagina-2")).not.toBeNull();
    expect(screen.queryByTestId("pagina-3")).toBeNull();
    act(() => io["150% 0px"]([e(1, false)])); // fuera de lo cercano pero no lejos: sigue dibujada
    act(() => void vi.advanceTimersByTime(150));
    expect(screen.queryByTestId("pagina-1")).not.toBeNull();
    act(() => io["400% 0px"]([e(1, false)]));
    expect(screen.queryByTestId("pagina-1")).toBeNull();
  });

  it("selección que cruza páginas: no se desmonta ninguna al arrastrar, un subrayado por página y la IA recibe todos", async () => {
    type Cb = (es: Partial<IntersectionObserverEntry>[]) => void;
    const io: Record<string, Cb> = {};
    const prev = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      constructor(cb: Cb, o: IntersectionObserverInit) {
        io[o.rootMargin!] = cb;
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
    onTestFinished(() => void (globalThis.IntersectionObserver = prev));
    const onCreate = vi.fn(async (position: Highlight["position"], text: string) => ({ ...HL, id: `h${position.pageNumber}`, page_number: position.pageNumber, text, position }));
    const run = vi.fn();
    render(<PdfView {...props({ highlights: [], onCreate, aiActions: [{ label: "Explicar", run }] })} />);
    await screen.findByTestId("pagina-1");
    const page = (n: number) => document.querySelector(`[data-page="${n}"]`)!;
    act(() => io["150% 0px"]([2, 3].map((n) => ({ target: page(n), isIntersecting: true }))));
    await screen.findByTestId("pagina-3");
    // Arrastrando: la página del comienzo queda lejos, pero no se desmonta (el navegador perdería la selección).
    fireEvent.mouseDown(page(1));
    act(() => io["400% 0px"]([{ target: page(1), isIntersecting: false }]));
    expect(screen.queryByTestId("pagina-1")).not.toBeNull();
    const r = document.createRange();
    r.setStart(screen.getByTestId("pagina-1").firstChild!.firstChild!, 6);
    r.setEnd(screen.getByTestId("pagina-3").firstChild!.firstChild!, 5);
    Range.prototype.getClientRects = () => [{ left: 0, top: 100, right: 300, bottom: 110 }] as unknown as DOMRectList;
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    fireEvent.mouseUp(page(3));
    fireEvent.click(await screen.findByRole("button", { name: "Explicar" }));
    await waitFor(() => expect(run).toHaveBeenCalled());
    expect(onCreate.mock.calls.map(([p, t]) => [p.pageNumber, t])).toEqual([
      [1, "de prueba"],
      [2, "Texto de prueba"],
      [3, "Texto"],
    ]);
    const [h, hs] = run.mock.calls[0] as [Highlight, Highlight[]];
    expect(h.id).toBe("h1");
    expect(hs.map((x) => x.id)).toEqual(["h1", "h2", "h3"]);
  });

  it("una página del medio sin dibujar: avisa y no abre el menú (la IA no trabaja sobre una parte)", async () => {
    type Cb = (es: Partial<IntersectionObserverEntry>[]) => void;
    const io: Record<string, Cb> = {};
    const prev = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      constructor(cb: Cb, o: IntersectionObserverInit) {
        io[o.rootMargin!] = cb;
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
    onTestFinished(() => void (globalThis.IntersectionObserver = prev));
    const onAviso = vi.fn();
    render(<PdfView {...props({ highlights: [], onAviso })} />);
    await screen.findByTestId("pagina-1");
    act(() => io["150% 0px"]([{ target: document.querySelector('[data-page="3"]')!, isIntersecting: true }]));
    await screen.findByTestId("pagina-3");
    expect(screen.queryByTestId("pagina-2")).toBeNull();
    const r = document.createRange();
    r.setStart(screen.getByTestId("pagina-1").firstChild!.firstChild!, 0);
    r.setEnd(screen.getByTestId("pagina-3").firstChild!.firstChild!, 5);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    fireEvent.mouseUp(screen.getByTestId("pagina-3"));
    expect(onAviso).toHaveBeenCalledWith(expect.stringContaining("aún no se ha dibujado"));
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("selección de varias páginas: si falla un subrayado, la IA no arranca con una parte (lo creado queda)", async () => {
    const onCreate = vi.fn(async (position: Highlight["position"], text: string) =>
      position.pageNumber === 1 ? { ...HL, id: "h1", page_number: 1, text, position } : null,
    );
    type Cb = (es: Partial<IntersectionObserverEntry>[]) => void;
    const io: Record<string, Cb> = {};
    const prev = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      constructor(cb: Cb, o: IntersectionObserverInit) {
        io[o.rootMargin!] = cb;
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
    onTestFinished(() => void (globalThis.IntersectionObserver = prev));
    const run = vi.fn();
    render(<PdfView {...props({ highlights: [], onCreate, aiActions: [{ label: "Explicar", run }] })} />);
    await screen.findByTestId("pagina-1");
    act(() => io["150% 0px"]([{ target: document.querySelector('[data-page="2"]')!, isIntersecting: true }]));
    await screen.findByTestId("pagina-2");
    const r = document.createRange();
    r.setStart(screen.getByTestId("pagina-1").firstChild!.firstChild!, 0);
    r.setEnd(screen.getByTestId("pagina-2").firstChild!.firstChild!, 5);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    fireEvent.mouseUp(screen.getByTestId("pagina-1"));
    fireEvent.click(await screen.findByRole("button", { name: "Explicar" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(run).not.toHaveBeenCalled();
  });

  it("tras recargar el documento con el mismo número de páginas, observa las páginas nuevas (CodeRabbit, PR #26)", async () => {
    const observed: Element[] = [];
    const prev = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      observe(el: Element) {
        observed.push(el);
      }
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
    onTestFinished(() => void (globalThis.IntersectionObserver = prev));
    render(<PdfView {...props()} />);
    await waitFor(() => expect(observed).toContain(document.querySelector('[data-page="1"]')));
    const viejo = document.querySelector('[data-page="1"]');
    act(() => seen.reload());
    await waitFor(() => expect(document.querySelector('[data-page="1"]')).not.toBe(viejo));
    await waitFor(() => expect(observed).toContain(document.querySelector('[data-page="1"]')));
  });

  it("si el scroll no llega a la página pedida (final del documento, páginas bajas), el contador marca la pedida (CodeRabbit, PR #26)", async () => {
    const onPage = vi.fn();
    const { rerender } = render(<PdfView {...props({ onPage })} />);
    await screen.findByTestId("pagina-1");
    const visor = document.querySelector<HTMLElement>(".overflow-auto")!;
    let pos = 0;
    // El scroll no pasa de 1500: la página 3 (en 3000) nunca llega arriba.
    Object.defineProperty(visor, "scrollTop", { configurable: true, get: () => pos, set: (v: number) => void (pos = Math.min(v, 1500)) });
    rerender(<PdfView {...props({ onPage, jump: { page: 3, n: 1 } })} />);
    await waitFor(() => expect(onPage).toHaveBeenLastCalledWith(3));
    fireEvent.scroll(visor); // el evento del mismo salto: sigue siendo la 3
    expect(onPage).toHaveBeenLastCalledWith(3);
    visor.scrollTop = 0; // el usuario sube: vuelve a contar por la posición
    fireEvent.scroll(visor);
    expect(onPage).toHaveBeenLastCalledWith(1);
  });
});

describe("notas al margen", () => {
  it("cada tarjeta queda a la altura de su subrayado sin pisarse; Escape en ella no toca el menú; oculta no se desmonta", async () => {
    const b = { ...HL, id: "b", position: { ...HL.position, boundingRect: { ...rect, y1: 0.21 } } };
    const tarjetas = [HL, b].map((h) => ({ h, node: <button type="button">nota {h.id}</button> }));
    const p = props({ highlights: [HL, b], margen: { abierto: true, tarjetas } });
    const { rerender } = render(<PdfView {...p} />);
    const boton = await screen.findByRole("button", { name: "nota b" });
    const tops = () => [...document.querySelectorAll<HTMLElement>("[data-tarjeta]")].map((e) => parseFloat(e.style.top));
    // Hoja: 600 - 320 (notas) - 32 = 248 de ancho y 322,4 de alto; la página 2 empieza en 16 + 322,4 + 16.
    const y = 16 + 322.4 + 16 - 8;
    await waitFor(() => expect(tops()[0]).toBeCloseTo(y + 0.2 * 322.4));
    expect(tops()[1]).toBeCloseTo(y + 0.2 * 322.4 + 40 + 8); // se pisaban: baja
    rerender(<PdfView {...p} selected="b" />);
    expect(tops()[1]).toBeCloseTo(y + 0.21 * 322.4); // elegida: junto a su línea
    fireEvent.click(await screen.findAllByRole("button", { name: "Subrayado Definición: Costo fijo" }).then((x) => x[0]));
    boton.focus();
    fireEvent.keyUp(boton, { key: "Escape" });
    expect(document.activeElement).toBe(boton);
    rerender(<PdfView {...p} margen={{ abierto: false, tarjetas }} />);
    expect(boton.isConnected).toBe(true);
    expect(screen.queryByRole("button", { name: "nota b" })).toBeNull();
  });
});

it("ocultar las notas no mueve el PDF aunque una tarjeta sobresalga por debajo de la última página (CodeRabbit, PR #54)", async () => {
  let alto = 5000; // con las tarjetas; las páginas miden siempre lo mismo
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => alto });
  onTestFinished(() => void delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight);
  const margen = { abierto: true, tarjetas: [{ h: HL, node: <p>nota</p> }] };
  const p = props({ jump: { page: 2, n: 1 }, margen });
  const { rerender } = render(<PdfView {...p} />);
  await waitFor(() => expect(scrollSets).toContain(2000 - 16));
  scrollSets.length = 0;
  alto = 3000;
  rerender(<PdfView {...p} margen={{ ...margen, abierto: false }} />);
  expect(scrollSets.at(-1)).toBe(2000 - 16);
});

describe("ancho del visor", () => {
  it("abrir o cerrar la barra lateral o el panel escala las páginas sin redibujarlas; la ventana redibuja una vez", async () => {
    let avisar = () => {};
    const prev = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb: () => void) {
        avisar = cb;
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    let ancho = 600;
    const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth")!;
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => ancho });
    const ventana = window.innerWidth;
    onTestFinished(() => {
      globalThis.ResizeObserver = prev;
      Object.defineProperty(HTMLElement.prototype, "clientWidth", desc);
      window.innerWidth = ventana;
    });
    window.innerWidth = 1000;
    seen.pages.length = 0; // lo que dejaron otras pruebas
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    render(<PdfView {...props()} />);
    await act(async () => {});
    const anchos = () => new Set(seen.pages.map((p) => p.width));
    const pagina = () => document.querySelector<HTMLElement>('[data-page="1"]')!;
    expect(anchos()).toEqual(new Set([1000 - 32])); // dibujada al ancho de la ventana
    expect(pagina().style.width).toBe(`${600 - 32}px`); // mostrada al del visor
    seen.pages.length = 0;
    for (const w of [580, 520, 450, 400, 344]) // la barra lateral animando su ancho, fotograma a fotograma
      act(() => {
        ancho = w;
        avisar();
        vi.advanceTimersByTime(16);
      });
    act(() => void vi.advanceTimersByTime(300));
    expect(pagina().style.width).toBe(`${344 - 32}px`);
    expect([...anchos()].every((w) => w === 1000 - 32)).toBe(true); // nunca se dibujó al ancho del visor
    seen.pages.length = 0;
    act(() => {
      window.innerWidth = 1400;
      window.dispatchEvent(new Event("resize"));
    });
    expect(seen.pages).toHaveLength(0); // espera a que la ventana se quede quieta
    act(() => void vi.advanceTimersByTime(300));
    expect(anchos()).toEqual(new Set([1400 - 32]));
  });
});
