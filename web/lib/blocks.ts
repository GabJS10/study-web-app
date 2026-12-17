// Texto plano de un documento de BlockNote (columna pages.plain_text, para la búsqueda).
// Sin dependencias de BlockNote: corre igual en el servidor (API) y en el cliente.

type Node = { type?: string; text?: string; content?: unknown; props?: Record<string, unknown>; children?: unknown; rows?: unknown; cells?: unknown };

function inlineText(content: unknown, mentions: boolean): string {
  if (!Array.isArray(content)) return "";
  return content
    // Las menciones (fase 5) se leen como «@etiqueta»: el extracto de backlinks y la búsqueda no las pierden.
    .map((c: Node) => (c?.type === "text" ? (c.text ?? "") : c?.type === "mention" ? (mentions ? `@${String(c.props?.label ?? "")}` : "") : inlineText(c?.content, mentions)))
    .join("");
}

function tableText(content: Node, mentions: boolean): string {
  if (!Array.isArray(content.rows)) return "";
  return content.rows
    .flatMap((row: Node) => (Array.isArray(row?.cells) ? row.cells : []))
    .map((cell: unknown) => inlineText(Array.isArray(cell) ? cell : (cell as Node)?.content, mentions))
    .filter(Boolean)
    .join(" ");
}

function blockText(block: Node, mentions: boolean): string {
  const content = block.content as Node | undefined;
  if (content && !Array.isArray(content) && content.type === "tableContent") return tableText(content, mentions);
  // Mermaid y fórmula guardan su texto en props (bloques sin contenido editable).
  if (block.type === "mermaid") return String(block.props?.code ?? "");
  if (block.type === "formula") return String(block.props?.latex ?? "");
  return inlineText(content, mentions);
}

/** Una línea por bloque (hijos incluidos, en orden); los bloques vacíos no dejan líneas. `mentions: false` omite las menciones. */
export function plainText(doc: unknown, mentions = true): string {
  if (!Array.isArray(doc)) return "";
  const lines: string[] = [];
  const walk = (blocks: unknown) => {
    if (!Array.isArray(blocks)) return;
    for (const b of blocks as Node[]) {
      const t = blockText(b, mentions);
      if (t) lines.push(t);
      walk(b.children);
    }
  };
  walk(doc);
  return lines.join("\n");
}
