// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { clipToPage, toPosition } from "./highlight-geometry";

// Rectángulos como los da Range.getClientRects() (píxeles de pantalla) sobre una página de 600×800 dibujada en (100, 50).
const at = (zoom: number) => {
  const page = { left: 100, top: 50, width: 600 * zoom, height: 800 * zoom };
  const r = (x1: number, y1: number, x2: number, y2: number) => ({
    left: page.left + x1 * zoom,
    top: page.top + y1 * zoom,
    right: page.left + x2 * zoom,
    bottom: page.top + y2 * zoom,
  });
  return {
    page,
    // Línea 1 en dos trozos (dos <span> de la capa de texto) y línea 2 entera.
    rects: [r(60, 80, 300, 100), r(300, 81, 540, 100), r(60, 100, 300, 120)],
  };
};

describe("toPosition", () => {
  it("une los trozos de cada línea y lleva todo a 0..1 de la página (width = height = 1)", () => {
    const { page, rects } = at(1);
    const p = toPosition(rects, page, 3);
    expect(p.pageNumber).toBe(3);
    expect(p.rects).toEqual([
      { x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.125, width: 1, height: 1, pageNumber: 3 },
      { x1: 0.1, y1: 0.125, x2: 0.5, y2: 0.15, width: 1, height: 1, pageNumber: 3 },
    ]);
    expect(p.boundingRect).toEqual({ x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.15, width: 1, height: 1, pageNumber: 3 });
  });

  it("da la misma posición con cualquier zoom", () => {
    const base = toPosition(at(1).rects, at(1).page, 3);
    for (const z of [0.75, 2.5]) expect(toPosition(at(z).rects, at(z).page, 3)).toEqual(base);
  });

  it("deja fuera lo que cae en otra página (la selección se corta en la primera)", () => {
    const { page, rects } = at(1);
    const otra = { left: 160, top: 50 + 800 + 20, right: 300, bottom: 50 + 800 + 40 }; // en la página siguiente
    expect(toPosition([...rects, otra], page, 3).rects).toHaveLength(2);
  });

  it("recorta a 0..1 y descarta rectángulos vacíos", () => {
    const { page } = at(1);
    const p = toPosition(
      [
        { left: 90, top: 130, right: 760, bottom: 150 }, // se sale por los dos lados
        { left: 300, top: 300, right: 300, bottom: 320 }, // ancho cero
      ],
      page,
      1,
    );
    expect(p.rects).toHaveLength(1);
    expect(p.rects[0].x1).toBe(0);
    expect(p.rects[0].x2).toBe(1);
  });

  it("sin rectángulos útiles no hay posición", () => {
    expect(toPosition([], at(1).page, 1).rects).toEqual([]);
  });
});

describe("clipToPage", () => {
  it("una selección que cruza a otra página se corta al último texto de la capa de texto de la primera", () => {
    document.body.innerHTML = `
      <div data-page="1"><div class="textLayer"><span>uno </span><span>dos</span><div class="endOfContent"></div></div><div class="hl"></div><button>b</button></div>
      <div data-page="2"><div class="textLayer"><span>tres</span></div></div>`;
    const [p1, p2] = [...document.querySelectorAll<HTMLElement>("[data-page]")];
    const r = document.createRange();
    r.setStart(p1.querySelector("span")!.firstChild!, 0);
    r.setEnd(p2.querySelector("span")!.firstChild!, 2);
    const c = clipToPage(r, p1)!;
    expect(c.toString()).toBe("uno dos");
    // Nada fuera de la capa de texto queda dentro (ni .endOfContent, ni los subrayados, ni los botones).
    for (const el of p1.querySelectorAll(".endOfContent, .hl, button")) expect(c.intersectsNode(el)).toBe(false);
    // Dentro de la misma página no cambia.
    const r2 = document.createRange();
    r2.setStart(p1.querySelector("span")!.firstChild!, 1);
    r2.setEnd(p1.querySelectorAll("span")[1].firstChild!, 2);
    expect(clipToPage(r2, p1)!.toString()).toBe("no do");
  });

  it("si la selección termina en un borde entre elementos de la capa, no se estira al texto que sigue (CodeRabbit, PR #7)", () => {
    document.body.innerHTML = `<div data-page="1"><div class="textLayer"><span>uno </span><span>dos</span><span> tres</span></div></div>`;
    const p1 = document.querySelector<HTMLElement>("[data-page]")!;
    const layer = p1.querySelector(".textLayer")!;
    const r = document.createRange();
    r.setStart(layer, 1);
    r.setEnd(layer, 2);
    expect(clipToPage(r, p1)!.toString()).toBe("dos");
  });
});
