import { describe, expect, it } from "vitest";
import { addMonths, dropInColumn, groupByDay, localDay, monthGrid, moveInColumn } from "./agenda";

describe("cuadrícula del mes (semanas de lunes a domingo)", () => {
  it("diciembre de 2026 empieza en martes: el lunes 30 de noviembre abre la primera semana", () => {
    const g = monthGrid("2026-12");
    expect(g[0][0]).toBe("2026-11-30");
    expect(g[0][1]).toBe("2026-12-01");
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(g.at(-1)!.at(-1)).toBe("2027-01-03");
  });

  it("febrero de 2028 es bisiesto: incluye el 29", () => {
    expect(monthGrid("2028-02").flat()).toContain("2028-02-29");
    expect(monthGrid("2027-02").flat()).not.toContain("2027-02-29");
  });

  it("marzo de 2026 empieza en domingo: necesita 6 semanas", () => {
    const g = monthGrid("2026-03");
    expect(g).toHaveLength(6);
    expect(g[0][6]).toBe("2026-03-01");
    expect(g[5]).toContain("2026-03-31");
  });

  it("febrero de 2027 empieza en lunes y tiene 28 días: exactamente 4 semanas", () => {
    expect(monthGrid("2027-02")).toHaveLength(4);
  });

  it("addMonths cruza años", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });

  it("localDay usa la fecha local, no la de UTC", () => {
    // 23:30 del 1 de diciembre en la zona del dispositivo, sea cual sea.
    expect(localDay(new Date(2026, 11, 1, 23, 30))).toBe("2026-12-01");
  });
});

describe("agrupar por día", () => {
  it("muestra hasta 3 por día y cuenta el resto como «+N más»", () => {
    const items = ["a", "b", "c", "d", "e"].map((id) => ({ id, day: "2026-12-03" }));
    const g = groupByDay(items, (x) => x.day, 3);
    expect(g.get("2026-12-03")).toEqual({ shown: items.slice(0, 3), more: 2 });
  });

  it("ignora los que no tienen día", () => {
    const g = groupByDay([{ id: "a", day: null }], (x) => x.day, 3);
    expect(g.size).toBe(0);
  });
});

describe("posición al soltar en una columna", () => {
  const col = [
    { id: "A", position: "a0" },
    { id: "B", position: "a1" },
    { id: "C", position: "a2" },
  ];

  it("antes de B queda entre A y B", () => {
    const p = dropInColumn(col, "C", "B");
    expect(p > "a0" && p < "a1").toBe(true);
  });

  it("al final (sin destino) queda después del último", () => {
    expect(dropInColumn(col, "A", null) > "a2").toBe(true);
  });

  it("con dos tarjetas en la misma posición no lanza y queda antes del destino", () => {
    const dup = [
      { id: "A", position: "a0" },
      { id: "B", position: "a1" },
      { id: "C", position: "a1" },
    ];
    const p = dropInColumn(dup, "A", "C");
    expect(p < "a1").toBe(true);
  });

  it("Alt+↑ sube una tarjeta un lugar; en el borde no cambia", () => {
    const [u] = moveInColumn(col, "C", -1)!;
    expect(u.id === "C" && u.position > "a0" && u.position < "a1").toBe(true);
    expect(moveInColumn(col, "A", -1)).toBeNull();
    expect(moveInColumn(col, "C", 1)).toBeNull();
  });
});
