import { describe, expect, it } from "vitest";
import type { PageSummary } from "./api-types";
import { buildTree, dropTarget, isInside } from "./tree";

const p = (id: string, parent: string | null, position: string): PageSummary => ({
  id,
  subject_id: "s",
  reading_id: null,
  parent_page_id: parent,
  title: id,
  icon: null,
  position,
  updated_at: "2026-11-30T00:00:00Z",
});

// a0: A (hijos A1 a0, A2 a1), a1: B
const pages = [p("B", null, "a1"), p("A2", "A", "a1"), p("A", null, "a0"), p("A1", "A", "a0")];

describe("buildTree", () => {
  it("ordena hermanas por posición y anida subpáginas", () => {
    const tree = buildTree(pages);
    expect(tree.map((n) => n.page.id)).toEqual(["A", "B"]);
    expect(tree[0].children.map((n) => n.page.id)).toEqual(["A1", "A2"]);
  });
});

describe("dropTarget", () => {
  it("antes de una hermana: posición entre la anterior y ella", () => {
    const t = dropTarget(pages, "B", "A2", "before");
    expect(t.parent_page_id).toBe("A");
    expect(t.position > "a0" && t.position < "a1").toBe(true);
  });

  it("después de la última hermana: posición mayor que ella", () => {
    const t = dropTarget(pages, "A1", "B", "after");
    expect(t.parent_page_id).toBeNull();
    expect(t.position > "a1").toBe(true);
  });

  it("dentro de una página: queda como su última subpágina", () => {
    const t = dropTarget(pages, "B", "A", "inside");
    expect(t.parent_page_id).toBe("A");
    expect(t.position > "a1").toBe(true);
  });

  it("ignora a la página arrastrada al calcular entre hermanas", () => {
    // Mover A1 justo después de sí misma no debe chocar con su propia posición.
    const t = dropTarget(pages, "A1", "A2", "before");
    expect(t.position < "a1").toBe(true);
  });
});

describe("isInside", () => {
  it("detecta si el destino está dentro del árbol de la página arrastrada (crearía un ciclo)", () => {
    expect(isInside(pages, "A", "A2")).toBe(true);
    expect(isInside(pages, "A", "A")).toBe(true);
    expect(isInside(pages, "A2", "A")).toBe(false);
  });
});
