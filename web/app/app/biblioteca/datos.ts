// Los libros y las Salas para las pantallas de la biblioteca (docs/plan-lectores.md, fase 3).
import { useCallback, useEffect, useRef, useState } from "react";
import { fechaCorta, localDay } from "@/lib/fechas";
import { allPages } from "@/lib/all-pages";
import { api, LIBRARY_CHANGED, notifyLibraryChanged } from "@/lib/api-client";
import type { Id, Reading, Subject, UpdateReading } from "@/lib/api-types";

/** Tipo del arrastre de un libro a una Sala. */
export const ARRASTRE_LIBRO = "application/x-atril-libro";

export const porPosicion = <T extends { position: string }>(xs: T[]) => [...xs].sort((a, b) => (a.position < b.position ? -1 : 1));

/** Todos los libros y las Salas; se recargan al volver a la pantalla y cuando algo de la biblioteca cambia. */
// shortcut: trae la biblioteca entera y filtra en el navegador; filtrar en la API si alguien pasa de unos miles de libros.
export function useBiblioteca() {
  const [datos, setDatos] = useState<{ libros: Reading[]; salas: Subject[] } | null>(null);
  const [error, setError] = useState("");
  const turno = useRef(0); // solo vale la respuesta más nueva
  const cargar = useCallback(async () => {
    const n = ++turno.current;
    try {
      const [libros, salas] = await Promise.all([allPages(api.listReadings), api.listSubjects()]);
      if (n !== turno.current) return;
      setDatos({ libros, salas: porPosicion(salas.items) });
      setError("");
    } catch (e) {
      if (n === turno.current) setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
    cargar();
    window.addEventListener(LIBRARY_CHANGED, cargar);
    return () => window.removeEventListener(LIBRARY_CHANGED, cargar);
  }, [cargar]);
  return { datos, error, setError, cargar };
}

export const cambiarLibro = (id: Id, b: UpdateReading) => api.updateReading(id, b).then(notifyLibraryChanged);

let fila: Promise<unknown> = Promise.resolve();
/** Mete o saca un libro de una Sala. La API recibe la lista entera: de a uno y leyéndola antes, para no perder el cambio anterior. */
export function cambiarSala(libroId: Id, salaId: Id, dentro: boolean) {
  const cambio = fila.then(async () => {
    const { subject_ids } = await api.getReading(libroId);
    if (subject_ids.includes(salaId) !== dentro) await cambiarLibro(libroId, { subject_ids: dentro ? [...subject_ids, salaId] : subject_ids.filter((x) => x !== salaId) });
  });
  fila = cambio.catch(() => {});
  return cambio;
}

/** Parte leída, de 0 a 1; null si no se sabe cuántas páginas tiene. */
export const avance = (l: Reading) => (l.status === "done" ? 1 : l.total_pages ? l.pages_read / l.total_pages : null);
export const porcentaje = (n: number) => `${Math.round(n * 100)} %`;
/** Lo que falta para la fecha puesta en «Terminarlo antes del»; null sin fecha o ya leído. */
export function metaDe(l: Reading, hoy = localDay(new Date())) {
  const faltan = l.total_pages === null ? null : l.total_pages - l.pages_read;
  if (!l.target_date || l.status === "done" || faltan === 0) return null;
  const antes = `antes del ${fechaCorta(l.target_date)}`;
  const dias = (Date.parse(l.target_date) - Date.parse(hoy)) / 86_400_000;
  if (faltan === null || dias < 0) return `Terminarlo ${antes}`;
  const n = Math.ceil(faltan / Math.max(dias, 1)); // el mismo día aún queda hoy
  return `${n} ${n === 1 ? "página" : "páginas"} al día para terminarlo ${antes}`;
}
export const cuantos = (n: number) => (n === 1 ? "1 libro" : `${n} libros`);

const desc = (a: string, b: string) => (a > b ? -1 : a < b ? 1 : 0);
export const ORDENES = {
  reciente: ["Últimos leídos", (a: Reading, b: Reading) => desc(a.last_read_at ?? "", b.last_read_at ?? "") || desc(a.created_at, b.created_at)],
  titulo: ["Título", (a: Reading, b: Reading) => a.title.localeCompare(b.title, "es", { numeric: true })],
  autor: ["Autor", (a: Reading, b: Reading) => (a.author ?? "\uffff").localeCompare(b.author ?? "\uffff", "es") || a.title.localeCompare(b.title, "es", { numeric: true })],
  anadido: ["Añadidos hace poco", (a: Reading, b: Reading) => desc(a.created_at, b.created_at)],
  avance: ["Avance", (a: Reading, b: Reading) => (avance(b) ?? 0) - (avance(a) ?? 0)],
} as const;
export type Orden = keyof typeof ORDENES;

const TONOS = 14; // [data-tono] en globals.css
/** El tono de la portada tipográfica: siempre el mismo para un libro (FNV-1a de su id). */
export function tonoDe(id: Id) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return (h >>> 0) % TONOS;
}
