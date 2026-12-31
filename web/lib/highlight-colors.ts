// Colores del subrayado (fase 5): orden, significados por defecto y clases de fondo. Las llamadas a la API están en api-client.ts.
import type { HighlightColor, HighlightLabels } from "./api-types";

export const COLORS: HighlightColor[] = ["yellow", "green", "blue", "red", "purple"];
/** Valores por defecto del contrato, para mostrar algo si la API todavía no responde. */
export const DEFAULT_LABELS: HighlightLabels = { yellow: "Idea", green: "Vocabulario", blue: "Cita", red: "Duda", purple: "Importante" };
/** Nombre del pigmento: identifica el color aunque su significado esté editado. */
export const COLOR_NAMES: HighlightLabels = { yellow: "ocre", green: "salvia", blue: "pizarra", red: "siena", purple: "malva" };
/** Clase de fondo de cada color (los pigmentos de globals.css, iguales en los dos temas). */
export const COLOR_BG: Record<HighlightColor, string> = {
  yellow: "bg-pigment-ocre",
  green: "bg-pigment-sage",
  blue: "bg-pigment-slate",
  red: "bg-pigment-sienna",
  purple: "bg-pigment-mauve",
};
