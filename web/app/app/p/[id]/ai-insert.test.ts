// @vitest-environment jsdom
// «Insertar» de un comando con IA (fase 6): los bloques van bajo el bloque del comando, con el editor real de BlockNote.
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { insertResult } from "./ai-insert";
import { MermaidBlock } from "./blocks";

const schema = BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, mermaid: MermaidBlock() } });
const para = (id: string, text: string) => ({ id, type: "paragraph" as const, content: text ? [{ type: "text" as const, text, styles: {} }] : [] });

function editor() {
  const e = BlockNoteEditor.create({ schema, initialContent: [para("a", "Primero"), para("b", ""), para("c", "Último")] });
  e.mount(document.createElement("div"));
  return e;
}

describe("insertResult", () => {
  it("el markdown se vuelve bloques y reemplaza el párrafo vacío donde se escribió «/»", () => {
    const e = editor();
    insertResult(e, "b", { kind: "text", text: "- Punto de equilibrio\n- Margen" });
    expect(e.document.map((b) => b.type)).toEqual(["paragraph", "bulletListItem", "bulletListItem", "paragraph"]);
    expect(e.document.at(-1)!.id).toBe("c");
  });

  it("bajo un bloque con texto va después; un mapa es un bloque Mermaid", () => {
    const e = editor();
    insertResult(e, "a", { kind: "mermaid", code: "mindmap\n  root((Costos))" });
    expect(e.document[1]).toMatchObject({ type: "mermaid", props: { code: "mindmap\n  root((Costos))" } });
    expect(e.document[0].id).toBe("a");
  });
});
