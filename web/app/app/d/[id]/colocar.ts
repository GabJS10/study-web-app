// Cuentas de las notas al margen del lector: dónde va cada tarjeta y cómo se agrupan las páginas en el mapa.
import type { Highlight } from "@/lib/api-types";

export const MARGEN_ANCHO = 320; // px de la columna de notas, dentro del visor
const SEPARACION = 8; // px entre tarjetas

/**
 * Altura de cada tarjeta: la de su subrayado (`ys`, en orden) sin pisarse. La elegida (`fija`) queda junto a su línea
 * y las demás se corren hacia arriba o hacia abajo; si no caben por arriba, todas se apilan hacia abajo.
 */
export function colocar(ys: number[], altos: number[], fija = -1): number[] {
  const apilar = (t: number[], desde: number) => {
    for (let i = desde; i < t.length; i++) t[i] = Math.max(t[i], i ? t[i - 1] + altos[i - 1] + SEPARACION : SEPARACION);
    return t;
  };
  if (fija >= 0) {
    const t = apilar([...ys], fija + 1);
    for (let i = fija - 1; i >= 0; i--) t[i] = Math.min(t[i], t[i + 1] - altos[i] - SEPARACION);
    if (t[0] >= SEPARACION) return t;
  }
  return apilar([...ys], 0);
}

export type Grupo = { desde: number; hasta: number; hs: Highlight[] };

/** Filas del mapa: una por página con subrayados; si no caben en `max` filas, varias páginas seguidas por fila. */
export function agrupar(orden: Highlight[], max: number): Grupo[] {
  const paginas = [...new Set(orden.map((h) => h.page_number))];
  const porFila = Math.ceil(paginas.length / Math.max(1, max));
  const out: Grupo[] = [];
  for (let i = 0; i < paginas.length; i += porFila) {
    const ps = paginas.slice(i, i + porFila);
    out.push({ desde: ps[0], hasta: ps.at(-1)!, hs: orden.filter((h) => ps.includes(h.page_number)) });
  }
  return out;
}
