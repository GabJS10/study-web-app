import { expect, it } from "vitest";
import type { Highlight } from "@/lib/api-types";
import { agrupar, colocar } from "./colocar";

it("cada tarjeta va junto a su línea; las que se pisan bajan", () => {
  expect(colocar([100, 110, 500], [50, 50, 50])).toEqual([100, 158, 500]);
  expect(colocar([0], [50])).toEqual([8]);
});

it("la elegida no se mueve de su línea: las de antes suben y las de después bajan", () => {
  expect(colocar([300, 310, 320], [50, 50, 50], 1)).toEqual([252, 310, 368]);
  expect(colocar([20, 30], [50, 50], 1)).toEqual([20, 78]); // arriba no hay sitio: se apilan
});

it("el mapa junta páginas seguidas cuando no caben en la altura", () => {
  const orden = [3, 3, 5, 8, 9, 12].map((page_number, i) => ({ id: String(i), page_number }) as Highlight);
  expect(agrupar(orden, 10).map((g) => [g.desde, g.hasta, g.hs.length])).toEqual([[3, 3, 2], [5, 5, 1], [8, 8, 1], [9, 9, 1], [12, 12, 1]]);
  expect(agrupar(orden, 2).map((g) => [g.desde, g.hasta, g.hs.length])).toEqual([[3, 8, 4], [9, 12, 2]]);
  expect(agrupar([], 5)).toEqual([]);
});
