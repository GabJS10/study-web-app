// Lógica pura de la agenda (fase 2): días locales, cuadrícula del mes, agrupar por día y posiciones del tablero.
// Los días son texto "YYYY-MM-DD" (sin zona horaria): nunca se sacan con toISOString(), que usa UTC.
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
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

/** "YYYY-MM" desplazado `n` meses. */
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}

/** Semanas (de lunes a domingo) que cubren el mes "YYYY-MM", con los días de los meses vecinos para completar. */
export function monthGrid(ym: string): LocalDate[][] {
  const [y, m] = ym.split("-").map(Number);
  // Aritmética en UTC solo para contar días: el resultado es texto, no depende de la zona.
  const first = Date.UTC(y, m - 1, 1);
  const offset = (new Date(first).getUTCDay() + 6) % 7; // lunes = 0
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const weeks = Math.ceil((offset + days) / 7);
  const day = (i: number) => {
    const d = new Date(first + (i - offset) * 86_400_000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  };
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, i) => day(w * 7 + i)));
}

/** Agrupa por día: los primeros `max` se muestran y el resto se cuenta como «+N más». */
export function groupByDay<T>(items: T[], dayOf: (x: T) => LocalDate | null, max: number) {
  const out = new Map<LocalDate, { shown: T[]; more: number }>();
  for (const x of items) {
    const d = dayOf(x);
    if (!d) continue;
    const g = out.get(d) ?? { shown: [], more: 0 };
    if (g.shown.length < max) g.shown.push(x);
    else g.more++;
    out.set(d, g);
  }
  return out;
}

type Ordered = { id: string; position: string };
// Comparación por código de carácter, como la columna `position COLLATE "C"`; a igual posición, por id (orden estable).
export const byPosition = (a: Ordered, b: Ordered) =>
  a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Posición de `dragged` al soltarla antes de `beforeId` (o al final si es null) en una columna. */
export function dropInColumn(items: Ordered[], dragged: string, beforeId: string | null): string {
  // Soltar una tarjeta sobre sí misma no la mueve.
  const self = beforeId === dragged ? items.find((x) => x.id === dragged) : undefined;
  if (self) return self.position;
  const others = items.filter((x) => x.id !== dragged).sort(byPosition);
  const i = beforeId === null ? others.length : others.findIndex((x) => x.id === beforeId);
  const hi = i >= 0 && i < others.length ? others[i].position : null;
  // Con posiciones repetidas (dos pestañas crearon al final) no hay clave entre iguales: se usa la anterior menor.
  const lo = (hi === null ? others.at(-1) : others.slice(0, i).filter((x) => x.position < hi).at(-1))?.position ?? null;
  return generateKeyBetween(lo, hi);
}

/**
 * Alt+↑/↓: mueve `id` un lugar (`delta` = -1 o 1). Devuelve las posiciones a guardar, o null si ya está en el borde.
 * Normalmente es una sola; si los vecinos tienen la misma posición no hay clave entre ellos y se renumera la columna.
 */
export function moveInColumn(items: Ordered[], id: string, delta: -1 | 1): Ordered[] | null {
  const sorted = [...items].sort(byPosition);
  const i = sorted.findIndex((x) => x.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= sorted.length) return null;
  const order = sorted.filter((x) => x.id !== id);
  order.splice(j, 0, sorted[i]);
  const lo = order[j - 1]?.position ?? null;
  const hi = order[j + 1]?.position ?? null;
  if (lo === null || hi === null || lo < hi) return [{ id, position: generateKeyBetween(lo, hi) }];
  const keys = generateNKeysBetween(null, null, order.length);
  return order.map((x, k) => ({ id: x.id, position: keys[k] }));
}
