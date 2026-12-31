// Portada, color y autor sacados del propio PDF: al subirlo, o la primera vez que se abre uno que no los tiene.
import type { PDFDocumentProxy } from "pdfjs-dist";
import { api, notifyLibraryChanged, uploadImage } from "@/lib/api-client";
import type { Id } from "@/lib/api-types";

const ANCHO = 480; // px: el doble de la portada más grande que se muestra
const ALTO_MAX = 1440;

/** El color más representativo, o null si es casi todo papel y tinta. Como en Atril (cover_color.rs): sin blancos, negros
 * ni grises, por matices de 30°, y un bloque pequeño pero vivo gana a un fondo apagado. */
export function colorDominante(rgba: ArrayLike<number>): string | null {
  const grupos = Array.from({ length: 12 }, () => [0, 0, 0, 0]); // peso, r, g, b
  let conColor = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    if (max < 28 || min > 228 || d / max < 0.2) continue;
    const matiz = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4; // -1..5, en tramos de 60°
    const peso = 0.2 + (d / max) ** 2;
    const grupo = grupos[(Math.round(matiz * 2) + 12) % 12];
    [peso, peso * r, peso * g, peso * b].forEach((x, k) => (grupo[k] += x));
    conColor++;
  }
  if (!conColor || conColor < (rgba.length / 4) * 0.005) return null;
  const [peso, ...suma] = grupos.reduce((a, g) => (g[0] > a[0] ? g : a));
  return `#${suma.map((x) => Math.round(x / peso).toString(16).padStart(2, "0")).join("")}`;
}

/** El autor de los metadatos, si parece uno: muchos programas ponen ahí el nombre del usuario del equipo. */
export function autorDe(author: unknown): string | null {
  const a = typeof author === "string" ? author.replace(/[\s\p{Cc}]+/gu, " ").trim() : "";
  if (!a || a.length > 300 || a.includes("@")) return null;
  return /^(unknown|desconocido|anonymous|an[oó]nimo|author|autor|user|usuario|owner|admin|administrator|administrador|(microsoft office|windows) user|usuario de (microsoft office|windows))$/i.test(a) ? null : a;
}

async function leer(pdf: PDFDocumentProxy) {
  const pagina = await pdf.getPage(1);
  const { width, height } = pagina.getViewport({ scale: 1 });
  const viewport = pagina.getViewport({ scale: Math.min(ANCHO / width, ALTO_MAX / height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await pagina.render({ canvas, viewport }).promise;
  const blob = await new Promise<Blob | null>((si) => canvas.toBlob(si, "image/webp", 0.85)); // sin WebP, el navegador da PNG
  if (!blob) throw new Error("No se pudo dibujar la portada.");
  // En una miniatura: el suavizado de las letras tiñe sus bordes, y una página de texto negro parecería tener color.
  const mini = document.createElement("canvas");
  mini.width = 64;
  mini.height = Math.max(1, Math.round((64 * canvas.height) / canvas.width));
  const ctx = mini.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, 0, 0, mini.width, mini.height);
  const { info } = await pdf.getMetadata();
  return {
    imagen: new File([blob], "portada", { type: blob.type }),
    color: colorDominante(ctx.getImageData(0, 0, mini.width, mini.height).data),
    autor: autorDe((info as { Author?: unknown }).Author),
  };
}

const enMarcha = new Map<Id, Promise<void>>();
/** Completa un libro que aún no tiene portada. Lo que el usuario ya escribió no se toca. */
export function completarLibro(pdf: PDFDocumentProxy, id: Id): Promise<void> {
  const ya = enMarcha.get(id);
  if (ya) return ya;
  const p = completar(pdf, id).finally(() => enMarcha.delete(id));
  enMarcha.set(id, p);
  return p;
}

async function completar(pdf: PDFDocumentProxy, id: Id) {
  if ((await api.getReading(id)).cover_url) return;
  const { imagen, color, autor } = await leer(pdf);
  // La portada va al final: es lo que dice que ya se hizo. Si algo falla antes, se repite al abrir el libro.
  if (color || autor) await api.updateReading(id, { ...(color && { cover_color: color }), ...(autor && { author_if_empty: autor }) });
  await uploadImage(imagen, { reading_id: id });
  notifyLibraryChanged();
}

export async function completarDesdeArchivo(file: File, id: Id) {
  const { pdfjs, PDF_OPTIONS } = await import("@/lib/pdfjs");
  const carga = pdfjs.getDocument({ ...PDF_OPTIONS, data: await file.arrayBuffer() });
  try {
    await completarLibro(await carga.promise, id);
  } finally {
    await carga.destroy();
  }
}
