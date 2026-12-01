// Validación de la forma del documento de BlockNote que llega a la API (frontera de confianza).
// Solo lo estructural: lo que haría fallar al servidor (plainText), a Postgres (NUL) o al editor al abrirlo.

const MAX_DEPTH = 100; // niveles de bloques anidados; BlockNote real no pasa de unos pocos

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

function inline(items: unknown, path: string): string | null {
  if (!Array.isArray(items)) return `${path}: debe ser una lista`;
  for (const [i, it] of items.entries()) {
    if (!isObj(it) || typeof it.type !== "string") return `${path}[${i}]: elemento inválido`;
    if (it.text !== undefined && typeof it.text !== "string") return `${path}[${i}].text: debe ser texto`;
    if (it.content !== undefined) {
      const e = inline(it.content, `${path}[${i}].content`);
      if (e) return e;
    }
  }
  return null;
}

function blocks(list: unknown, path: string, depth: number): string | null {
  if (!Array.isArray(list)) return `${path}: debe ser una lista`;
  if (depth > MAX_DEPTH) return `${path}: más de ${MAX_DEPTH} niveles de anidación`;
  for (const [i, b] of list.entries()) {
    const at = `${path}[${i}]`;
    if (!isObj(b) || typeof b.type !== "string") return `${at}: bloque inválido`;
    if (b.props !== undefined && !isObj(b.props)) return `${at}.props: debe ser un objeto`;
    const c = b.content;
    if (c !== undefined) {
      const e = isObj(c) ? (c.type === "tableContent" && Array.isArray(c.rows) ? null : `${at}.content: tabla inválida`) : inline(c, `${at}.content`);
      if (e) return e;
    }
    if (b.children !== undefined) {
      const e = blocks(b.children, `${at}.children`, depth + 1);
      if (e) return e;
    }
  }
  return null;
}

/** null si el contenido es válido; si no, un mensaje con la ruta del primer problema. */
export function contentError(content: unknown[]): string | null {
  const e = blocks(content, "content", 1);
  if (e) return e;
  // Postgres rechaza \u0000 en jsonb y text: se revisa cada clave y cada texto (un replacer los visita todos).
  let nul = false;
  JSON.stringify(content, (k, v) => ((nul ||= k.includes("\0") || (typeof v === "string" && v.includes("\0"))), v));
  return nul ? "no puede contener el carácter NUL" : null;
}
