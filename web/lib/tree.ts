import { generateKeyBetween } from "fractional-indexing";
import type { Id, PageSummary } from "./api-types";

export type TreeNode = { page: PageSummary; children: TreeNode[] };
export type Drop = "before" | "after" | "inside";

// Comparación por código de carácter: igual que la columna `position COLLATE "C"` de Postgres.
const byPosition = (a: PageSummary, b: PageSummary) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0);

function siblingsOf(pages: PageSummary[], parent: Id | null) {
  return pages.filter((p) => p.parent_page_id === parent).sort(byPosition);
}

/** Árbol de páginas de una materia, con las hermanas ordenadas por posición. */
export function buildTree(pages: PageSummary[], parent: Id | null = null): TreeNode[] {
  return siblingsOf(pages, parent).map((page) => ({ page, children: buildTree(pages, page.id) }));
}

/** ¿`target` es `dragged` o está dentro de sus subpáginas? Soltar ahí crearía un ciclo. */
export function isInside(pages: PageSummary[], dragged: Id, target: Id): boolean {
  for (let id: Id | null = target; id; id = pages.find((p) => p.id === id)?.parent_page_id ?? null) {
    if (id === dragged) return true;
  }
  return false;
}

/** Padre y posición nuevos al soltar `dragged` antes, después o dentro de `target`. */
export function dropTarget(pages: PageSummary[], dragged: Id, target: Id, where: Drop) {
  const others = pages.filter((p) => p.id !== dragged);
  const t = others.find((p) => p.id === target);
  if (!t) throw new Error("La página destino no existe");
  if (where === "inside") {
    const kids = siblingsOf(others, t.id);
    return { parent_page_id: t.id, position: generateKeyBetween(kids.at(-1)?.position ?? null, null) };
  }
  const sibs = siblingsOf(others, t.parent_page_id);
  const i = sibs.findIndex((p) => p.id === t.id);
  const [lo, hi] = where === "before" ? [sibs[i - 1], sibs[i]] : [sibs[i], sibs[i + 1]];
  const hiPos = hi?.position ?? null;
  let loPos: string | null = lo?.position ?? null;
  // Dos hermanas con la misma posición (dos pestañas crearon al final): no hay clave entre ellas,
  // así que se usa la anterior hermana con posición menor.
  if (loPos !== null && hiPos !== null && loPos >= hiPos) {
    const top = hiPos;
    loPos = sibs.filter((p) => p.position < top).at(-1)?.position ?? null;
  }
  return { parent_page_id: t.parent_page_id, position: generateKeyBetween(loPos, hiPos) };
}

/** Posición para agregar al final de una lista de hermanas (materias o páginas). */
export function positionAtEnd(items: { position: string }[]): string {
  const last = items.reduce<string | null>((max, x) => (max === null || x.position > max ? x.position : max), null);
  return generateKeyBetween(last, null);
}
