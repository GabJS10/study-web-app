// Servicio de imágenes de las páginas y portadas de los libros (00.2): subida directa a S3 con enlace firmado (PUT) y lectura con 302.
import { isDeepStrictEqual } from "node:util";
import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { and, eq, isNull } from "drizzle-orm";
import { images, pages, readings } from "../db/schema";
import type { ImageComplete, ImageMime, ImageUpload } from "./api-types";
import { withUser } from "./db";
import { ApiErr, check, invalid, notFound } from "./http";
import { BUCKET, espejar, paraNavegador, s3, urlLectura, urlSubida } from "./storage";

const MIMES: readonly ImageMime[] = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_BYTES = 10 * 1024 * 1024;

export async function createUpload(userId: string, body: unknown): Promise<ImageUpload> {
  const v = check(body);
  const id = v.uuid("id");
  const pageId = v.uuidOrNull("page_id") ?? null;
  const readingId = v.uuidOrNull("reading_id") ?? null; // portada de un libro
  const mimeType = v.oneOf("mime_type", MIMES);
  const bytes = v.int("bytes", 1, Number.MAX_SAFE_INTEGER);
  v.done();
  if (!pageId === !readingId) throw invalid({ page_id: "pasa page_id o reading_id (uno de los dos)" });
  if (bytes > MAX_BYTES) throw new ApiErr(413, "too_large", "La imagen supera los 10 MB.");
  const s3Key = `images/${id.toLowerCase()}`; // el mismo id en mayúsculas o minúsculas es la misma clave
  await withUser(userId, async (tx) => {
    const [owner] = pageId
      ? await tx.select({ id: pages.id }).from(pages).where(and(eq(pages.id, pageId), isNull(pages.deletedAt)))
      : await tx.select({ id: readings.id }).from(readings).where(and(eq(readings.id, readingId!), isNull(readings.deletedAt)));
    if (!owner) throw notFound();
    const values = { id, userId, pageId, readingId, s3Key, mimeType, bytes };
    const [row] = await tx.insert(images).values(values).onConflictDoNothing({ target: images.id }).returning();
    if (row) return;
    // Reintento: mismo id con los mismos datos, todavía sin confirmar.
    const [prev] = await tx.select().from(images).where(eq(images.id, id));
    const same = prev && !prev.uploaded && isDeepStrictEqual({ pageId: prev.pageId, readingId: prev.readingId, mimeType: prev.mimeType, bytes: prev.bytes }, { pageId, readingId, mimeType, bytes });
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
  });
  return {
    upload_url: paraNavegador(await urlSubida(s3Key, mimeType)),
    method: "PUT",
    headers: { "Content-Type": mimeType },
    expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  };
}

export function complete(userId: string, id: string): Promise<ImageComplete> {
  return withUser(userId, async (tx) => {
    const [img] = await tx.select().from(images).where(eq(images.id, id));
    if (!img) throw notFound();
    let head;
    try {
      head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: img.s3Key }));
    } catch {
      throw new ApiErr(409, "invalid_state", "La imagen todavía no se subió.");
    }
    // La URL firmada no ata tipo ni tamaño: se comprueba lo que de verdad se subió y se borra si no cuadra.
    const bad =
      head.ContentType !== img.mimeType
        ? invalid({ mime_type: "el archivo subido no es del tipo declarado" })
        : (head.ContentLength ?? Infinity) > Math.min(img.bytes, MAX_BYTES)
          ? new ApiErr(413, "too_large", "La imagen subida es más grande de lo declarado o supera los 10 MB.")
          : null;
    if (bad) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: img.s3Key }));
      throw bad;
    }
    await espejar(img.s3Key, head.ETag); // antes de confirmar, como en documents.complete
    await tx.update(images).set({ uploaded: true }).where(eq(images.id, id));
    return { id, src: `/api/v1/images/${id}` };
  });
}

/** Enlace firmado de lectura (vence en 15 min), para responder con 302. */
export function readUrl(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const [img] = await tx.select().from(images).where(and(eq(images.id, id), eq(images.uploaded, true)));
    if (!img) throw notFound();
    return paraNavegador(await urlLectura(img.s3Key));
  });
}
