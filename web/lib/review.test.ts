// Fallo aceptado de la revisión adversarial que no necesita base de datos. FALLA hoy a propósito.
import { describe, expect, it } from "vitest";
import type { PageSummary } from "./api-types";
import { dropTarget } from "./tree";

const p = (id: string, position: string): PageSummary => ({
  id,
  subject_id: "s",
  reading_id: null,
  parent_page_id: null,
  title: id,
  icon: null,
  position,
  updated_at: "2026-11-30T00:00:00Z",
});

describe("árbol", () => {
  it("[R1-8] soltar entre dos hermanas con la misma posición (dos pestañas crearon al final) no lanza", () => {
    const hermanas = [p("A", "a0"), p("B", "a1"), p("C", "a1")];
    expect(() => dropTarget(hermanas, "A", "C", "before")).not.toThrow();
  });
});
