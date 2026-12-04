// Colores del subrayado (fase 5): orden, significados por defecto y clases de fondo. Las llamadas a la API están en api-client.ts.
import type { HighlightColor, HighlightLabels } from "./api-types";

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
