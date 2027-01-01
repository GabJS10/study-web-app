// Días locales. Son texto "YYYY-MM-DD" (sin zona horaria): nunca se sacan con toISOString(), que usa UTC.
import type { LocalDate } from "./api-types";

const pad = (n: number) => String(n).padStart(2, "0");

/** Día local del dispositivo para una fecha. */
export const localDay = (d: Date): LocalDate => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** «2026-12-11» → «11 dic»; con el año si no es el actual. A mediodía, para que ningún huso cambie el día. */
export function fechaCorta(d: LocalDate): string {
  const x = new Date(`${d}T12:00:00`);
  const otroAnio = x.getFullYear() !== new Date().getFullYear();
  return x.toLocaleDateString("es", { day: "numeric", month: "short", ...(otroAnio && { year: "numeric" }) });
}
