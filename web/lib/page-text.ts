// Idioma de una página para la búsqueda (columna language). El texto plano sale de lib/blocks.ts (plainText).
import { franc } from "franc-min";

/** Diccionario de Postgres para el texto: español, inglés o simple si es corto o no se reconoce. */
export function detectLanguage(text: string): "spanish" | "english" | "simple" {
  const code = franc(text.slice(0, 5000), { only: ["spa", "eng"] });
  return code === "spa" ? "spanish" : code === "eng" ? "english" : "simple";
}
