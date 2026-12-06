import type { BlockNoteEditor } from "@blocknote/core";
import type { Insertable } from "../../ai-preview";

/** Pone en la página lo que el estudiante aceptó, bajo el bloque donde pidió el comando. Si ese bloque quedó vacío
 * (el párrafo donde se escribió «/»), lo reemplaza; si ya no existe, va al final. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- el esquema del editor tiene bloques propios
export type AnyEditor = BlockNoteEditor<any, any, any>;

/** Bloques de archivo: el texto del modelo no trae archivos a la página (una URL externa cargaría al abrirla). */
const MEDIA = new Set(["image", "video", "audio", "file"]);
type B = { type: string; children?: B[] };
const noMedia = <T extends B>(bs: T[]): T[] => bs.filter((b) => !MEDIA.has(b.type)).map((b) => ({ ...b, children: noMedia(b.children ?? []) }));

export function insertResult(editor: AnyEditor, anchorId: string, r: Insertable) {
  const blocks = r.kind === "text" ? noMedia(editor.tryParseMarkdownToBlocks(r.text)) : [{ type: "mermaid", props: { code: r.code } }];
  const anchor = editor.getBlock(anchorId) ?? editor.document.at(-1);
  if (!anchor || !blocks.length) return;
  const empty = anchor.type === "paragraph" && Array.isArray(anchor.content) && anchor.content.length === 0;
  if (empty) editor.replaceBlocks([anchor], blocks);
  else editor.insertBlocks(blocks, anchor, "after");
}
