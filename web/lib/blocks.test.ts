import { describe, expect, it } from "vitest";
import { plainText } from "./blocks";

describe("plainText", () => {
  it("incluye las menciones como @etiqueta (fase 5): el extracto de backlinks y la búsqueda no las pierden", () => {
    const doc = [
      {
        id: "1",
        type: "paragraph",
        props: {},
        content: [{ type: "text", text: "ver ", styles: {} }, { type: "mention", props: { type: "page", id: "x", label: "Costos" } }, { type: "text", text: " y más", styles: {} }],
        children: [],
      },
    ];
    expect(plainText(doc)).toBe("ver @Costos y más");
  });

  it("une el texto de párrafos, títulos e hijos, una línea por bloque", () => {
    const doc = [
      { id: "1", type: "heading", props: { level: 1 }, content: [{ type: "text", text: "Punto de ", styles: {} }, { type: "text", text: "equilibrio", styles: { bold: true } }], children: [] },
      {
        id: "2",
        type: "bulletListItem",
        props: {},
        content: [{ type: "text", text: "Costos fijos", styles: {} }],
        children: [{ id: "3", type: "paragraph", props: {}, content: [{ type: "text", text: "del período", styles: {} }], children: [] }],
      },
    ];
    expect(plainText(doc)).toBe("Punto de equilibrio\nCostos fijos\ndel período");
  });

  it("incluye el código de Mermaid y la fórmula LaTeX, que viven en props", () => {
    const doc = [
      { id: "m", type: "mermaid", props: { code: "graph TD\n  Ventas --> Margen" }, content: undefined, children: [] },
      { id: "f", type: "formula", props: { latex: "PE = \\frac{CF}{P - CV}" }, content: undefined, children: [] },
    ];
    expect(plainText(doc)).toBe("graph TD\n  Ventas --> Margen\nPE = \\frac{CF}{P - CV}");
  });

  it("lee enlaces, celdas de tabla y bloques de código, y omite bloques vacíos", () => {
    const doc = [
      { id: "a", type: "paragraph", props: {}, content: [{ type: "link", href: "https://x", content: [{ type: "text", text: "ver fuente", styles: {} }] }], children: [] },
      { id: "b", type: "paragraph", props: {}, content: [], children: [] },
      {
        id: "t",
        type: "table",
        props: {},
        content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: "CF", styles: {} }], { type: "tableCell", content: [{ type: "text", text: "1000", styles: {} }] }] }] },
        children: [],
      },
      { id: "c", type: "codeBlock", props: { language: "python" }, content: [{ type: "text", text: "pe = cf / (p - cv)", styles: {} }], children: [] },
    ];
    expect(plainText(doc)).toBe("ver fuente\nCF 1000\npe = cf / (p - cv)");
  });

  it("tolera contenido que no es una lista", () => {
    expect(plainText(null)).toBe("");
    expect(plainText("texto" as unknown)).toBe("");
  });
});
