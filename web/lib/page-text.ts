// Texto plano e idioma de una página de BlockNote, para la búsqueda (columnas plain_text y language).
import { franc } from "franc-min";

type Node = Record<string, unknown>;

// Bloques propios de la fase 1: "formula" guarda el LaTeX en props.latex y "mermaid" el diagrama en props.code.
const PROP_TEXT: Record<string, string> = { formula: "latex", mermaid: "code" };

function inline(items: unknown): string {
  if (!Array.isArray(items)) return "";
  return items
    .map((i: Node) => (typeof i.text === "string" ? i.text : inline(i.content)))
    .join("");
}

function blockText(b: Node): string {
  const prop = PROP_TEXT[b.type as string];
  if (prop) return String((b.props as Node | undefined)?.[prop] ?? "");
  const c = b.content as Node | unknown[] | undefined;
  if (c && !Array.isArray(c) && c.type === "tableContent")
    return ((c.rows as Node[]) ?? [])
      .flatMap((r) => ((r.cells as unknown[]) ?? []).map((cell) => inline(Array.isArray(cell) ? cell : (cell as Node).content)))
      .join(" ");
  return inline(c);
}

export function extractText(blocks: unknown[]): string {
  const out: string[] = [];
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const b of list as Node[]) {
      const t = blockText(b).trim();
      if (t) out.push(t);
      walk(b.children);
    }
  };
  walk(blocks);
  return out.join("\n");
}

/** Diccionario de Postgres para el texto: español, inglés o simple si es corto o no se reconoce. */
export function detectLanguage(text: string): "spanish" | "english" | "simple" {
  const code = franc(text.slice(0, 5000), { only: ["spa", "eng"] });
  return code === "spa" ? "spanish" : code === "eng" ? "english" : "simple";
}
