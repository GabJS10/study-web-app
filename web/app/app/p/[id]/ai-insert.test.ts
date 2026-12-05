// @vitest-environment jsdom
// «Insertar» de un comando con IA (fase 6): los bloques van bajo el bloque del comando, con el editor real de BlockNote.
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { afterEach, describe, expect, it } from "vitest";
import { insertResult } from "./ai-insert";
import { MermaidBlock } from "./blocks";

const schema = BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, mermaid: MermaidBlock() } });
const para = (id: string, text: string) => ({ id, type: "paragraph" as const, content: text ? [{ type: "text" as const, text, styles: {} }] : [] });

// Se desmontan al terminar: si no, un temporizador de ProseMirror corre después de cerrar jsdom.
const mounted: { unmount: () => void }[] = [];
afterEach(() => mounted.splice(0).forEach((e) => e.unmount()));

function editor() {
  const e = BlockNoteEditor.create({ schema, initialContent: [para("a", "Primero"), para("b", ""), para("c", "Último")] });
  e.mount(document.createElement("div"));
  mounted.push(e);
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

  it("no crea bloques de imagen, video, audio ni archivo (el modelo no trae archivos a la página)", () => {
    const e = editor();
    insertResult(e, "a", { kind: "text", text: "Antes\n\n![x](https://example.com/a.png)\n\n- lista ![y](https://example.com/b.png)\n\nDespués" });
    const all = (bs: { type: string; children?: unknown[] }[]): string[] => bs.flatMap((b) => [b.type, ...all((b.children ?? []) as never)]);
    const types = all(e.document as never);
    expect(types.filter((t) => ["image", "video", "audio", "file"].includes(t))).toEqual([]);
    expect(JSON.stringify(e.document)).toContain("Después");
  });
});
