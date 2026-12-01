// Fallos aceptados de la revisión adversarial de la fase 2 (revisores R5 y R6) en lógica pura.
// Cada prueba FALLA hoy a propósito: documenta el bug hasta que se arregle.
import { describe, expect, it } from "vitest";
import { dropInColumn, moveInColumn } from "./agenda";

/** Aplica las posiciones devueltas por moveInColumn. */
const aplicar = (items: { id: string; position: string }[], ups: { id: string; position: string }[] | null) =>
  items.map((x) => ({ ...x, position: ups?.find((u) => u.id === x.id)?.position ?? x.position }));
const orden = (items: { id: string; position: string }[]) =>
  [...items].sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1)).map((x) => x.id);

describe("tablero", () => {
  it("[R5-7a / R6-6] soltar una tarjeta sobre sí misma no la mueve", () => {
    const col = [
      { id: "A", position: "a0" },
      { id: "B", position: "a1" },
      { id: "C", position: "a2" },
    ];
    const p = dropInColumn(col, "B", "B");
    expect(orden(col.map((x) => (x.id === "B" ? { ...x, position: p } : x)))).toEqual(["A", "B", "C"]);
  });

  it("[R5-7b] Alt+↓ con posiciones repetidas baja la tarjeta un lugar", () => {
    const col = [
      { id: "A", position: "a0" },
      { id: "B", position: "a0" },
      { id: "C", position: "a0" },
    ];
    const ups = moveInColumn(col, "A", 1);
    expect(ups).not.toBeNull();
    expect(orden(aplicar(col, ups))).toEqual(["B", "A", "C"]);
  });

  it("[R6-7] Alt+↑ con posiciones repetidas sube la tarjeta un solo lugar", () => {
    const col = [
      { id: "A", position: "a0" },
      { id: "B", position: "a0" },
      { id: "C", position: "a1" },
    ];
    expect(orden(aplicar(col, moveInColumn(col, "C", -1)))).toEqual(["A", "C", "B"]);
  });
});
