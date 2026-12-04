// Llamadas del lector de PDF (fase 5): subrayados y significado de los colores. Contrato: lib/api-types.ts.
// shortcut: archivo aparte para no chocar con el subagente A en api-client.ts; se une a `api` al integrar.
import { call } from "./api-client";
import type { CreateHighlight, Highlight, HighlightColor, HighlightLabels, Id, List } from "./api-types";

export const reader = {
  listHighlights: (documentId: Id) => call<List<Highlight>>(`/documents/${documentId}/highlights`),
  createHighlight: (b: CreateHighlight) => call<Highlight>("/highlights", "POST", b),
  updateHighlight: (id: Id, color: HighlightColor) => call<Highlight>(`/highlights/${id}`, "PATCH", { color }),
  deleteHighlight: (id: Id) => call<void>(`/highlights/${id}`, "DELETE"),
  getLabels: () => call<HighlightLabels>("/highlight-labels"),
  putLabels: (b: HighlightLabels) => call<HighlightLabels>("/highlight-labels", "PUT", b),
};

export const COLORS: HighlightColor[] = ["yellow", "green", "blue", "red", "purple"];
/** Valores por defecto del contrato, para mostrar algo si la API todavía no responde. */
export const DEFAULT_LABELS: HighlightLabels = { yellow: "Definición", green: "Fórmula", blue: "Ejemplo", red: "Duda", purple: "Importante" };
/** Clase de fondo de cada color (tokens hl-* de globals.css; fijos en los dos temas porque van sobre la página blanca). */
export const COLOR_BG: Record<HighlightColor, string> = {
  yellow: "bg-hl-definicion",
  green: "bg-hl-formula",
  blue: "bg-hl-ejemplo",
  red: "bg-hl-duda",
  purple: "bg-hl-importante",
};
