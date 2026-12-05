// @vitest-environment jsdom
// Visor de PDF (fase 5): react-pdf va simulado con 3 páginas; jsdom no mide, así que tamaños y posiciones van fijos.
import { Activity, useEffect } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Highlight } from "@/lib/api-types";
import type { PdfViewProps } from "./pdf-view";

vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} },
  Document: ({ children, onLoadSuccess, className }: { children: React.ReactNode; onLoadSuccess: (d: unknown) => void; className: string }) => {
    useEffect(() => {
      onLoadSuccess({ numPages: 3, getPage: async () => ({ getViewport: () => ({ width: 100, height: 130 }) }) });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <div className={className}>{children}</div>;
  },
  Page: () => (
    <div className="textLayer">
      <span>Texto de prueba</span>
    </div>
  ),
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
  def("offsetHeight", () => 1000);
  def("offsetWidth", () => 800);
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
});
