import type { BlockNoteEditor } from "@blocknote/core";
import type { Insertable } from "../../ai-preview";

/** Pone en la página lo que el estudiante aceptó, bajo el bloque donde pidió el comando. Si ese bloque quedó vacío
 * (el párrafo donde se escribió «/»), lo reemplaza; si ya no existe, va al final. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- el esquema del editor tiene bloques propios
export function insertResult(editor: BlockNoteEditor<any, any, any>, anchorId: string, r: Insertable) {
  const blocks = r.kind === "text" ? editor.tryParseMarkdownToBlocks(r.text) : [{ type: "mermaid", props: { code: r.code } }];
  const anchor = editor.getBlock(anchorId) ?? editor.document.at(-1);
  if (!anchor || !blocks.length) return;
  const empty = anchor.type === "paragraph" && Array.isArray(anchor.content) && anchor.content.length === 0;
  if (empty) editor.replaceBlocks([anchor], blocks);
  else editor.insertBlocks(blocks, anchor, "after");
}
