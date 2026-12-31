// Servicio de documentos PDF (fases 3 y 4, 00.2): subida directa a S3 con enlace firmado (PUT), confirmación que
// deja el trabajo en la cola de PDFs, estado, lectura con 302, reintento y papelera. El worker de Python procesa.
import { isDeepStrictEqual } from "node:util";
import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { and, desc, eq, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { generateKeyBetween } from "fractional-indexing";
import { documents, highlights, notes, pages, readings, subjectReadings } from "../db/schema";
import type { Document, DocumentUpload } from "./api-types";
import { lockUser, type Tx, withUser } from "./db";
import { ApiErr, check, invalid, notFound } from "./http";
import { breakLinksTo } from "./links";
import { loosen } from "./pages";
import { enviar, PDF_QUEUE } from "./queue";
import { inSubject, readingOfDocument, subjectsOf } from "./salas";
import { BUCKET, espejar, paraNavegador, s3, urlLectura, urlSubida } from "./storage";
import { iso } from "./subjects";
import { assertSubject } from "./tasks";

const MAX_BYTES = 100 * 1024 * 1024; // 00.2: PDF de 100 MB como máximo
const SHA256 = /^[0-9a-f]{64}$/;
const PDF = "application/pdf";

/** Sin avances en este tiempo, un PDF «pendiente» perdió su mensaje (cola caída, DLQ, worker viejo): se muestra como
 *  fallido para poder reintentarlo. El worker toca la fila en cada intento y lote; entre dos pasan unos
 *  10 min. Si solo esperaba su turno en una cola larga, reintentar no paga dos veces (worker: candado por documento). */
const PARADO_MS = 30 * 60_000;

type Row = typeof documents.$inferSelect;
const parado = (r: Row) => r.status === "ready" && r.vectors === "pending" && Date.now() - Date.parse(r.updatedAt) > PARADO_MS;
const toDocument = ({ d: r, readingId, subjectIds }: { d: Row; readingId: string; subjectIds: string[] }): Document => ({
  id: r.id,
  reading_id: readingId,
  subject_ids: subjectIds,
  title: r.title,
  file_name: r.fileName,
  bytes: r.bytes,
  page_count: r.pageCount,
  status: r.status,
  progress: r.progress,
  vectors: parado(r) ? "error" : r.vectors,
  error_message: parado(r) ? "La preparación para el asistente se detuvo." : r.errorMessage,
  created_at: iso(r.createdAt),
  processed_at: r.processedAt ? iso(r.processedAt) : null,
});
const alive = isNull(documents.deletedAt);
/** Documentos con su libro y las Salas del libro. */
const select = (tx: Tx) =>
  tx
    .select({ d: documents, readingId: readings.id, subjectIds: subjectsOf(readings.id) })
    .from(documents)
    .innerJoin(readings, and(eq(readings.documentId, documents.id), isNull(readings.deletedAt)));

async function aliveDoc(tx: Tx, id: string, lock = false) {
  const q = tx.select().from(documents).where(and(eq(documents.id, id), alive));
  const [doc] = await (lock ? q.for("update") : q);
  if (!doc) throw notFound();
  return doc;
}

const message = (d: Row) => ({ document_id: d.id, user_id: d.userId, s3_key: d.s3Key });

export async function createUpload(userId: string, body: unknown): Promise<DocumentUpload> {
  const v = check(body);
  const id = v.uuid("id");
  const subjectId = v.uuidOrNull("subject_id") ?? null; // la Sala en la que se deja el libro, si se eligió una
  const title = v.str("title", 1, 300);
  const fileName = v.str("file_name", 1, 255);
  const bytes = v.int("bytes", 1, Number.MAX_SAFE_INTEGER);
  const sha256 = (body as Record<string, unknown> | null)?.sha256;
  v.done();
  if (typeof sha256 !== "string" || !SHA256.test(sha256)) throw invalid({ sha256: "64 caracteres hexadecimales en minúsculas" });
  if (bytes > MAX_BYTES) throw new ApiErr(413, "too_large", "El PDF supera los 100 MB.");
  const s3Key = `pdfs/${userId}/${id.toLowerCase()}.pdf`; // mismo formato que valida el worker
  await withUser(userId, async (tx) => {
    await assertSubject(tx, subjectId);
    const values = { id, userId, title, fileName, s3Key, sha256, bytes };
    const [row] = await tx.insert(documents).values(values).onConflictDoNothing({ target: documents.id }).returning();
    if (row) {
      // El libro nace con su PDF, con el mismo id, al final de los del usuario.
      const [{ last }] = await tx.select({ last: sql<string | null>`max(${readings.position})` }).from(readings);
      await tx.insert(readings).values({ id, userId, documentId: id, title, position: generateKeyBetween(last, null) });
      if (subjectId) await tx.insert(subjectReadings).values({ userId, subjectId, readingId: id });
      return;
    }
    // Reintento: mismo id con el mismo archivo, todavía sin confirmar. El título no cuenta: se puede cambiar en la ficha.
    const [prev] = await tx.select().from(documents).where(eq(documents.id, id));
    const same =
      prev &&
      prev.status === "uploading" &&
      isDeepStrictEqual([prev.fileName, prev.bytes, prev.sha256], [fileName, bytes, sha256]);
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
  });
  return {
    upload_url: paraNavegador(await urlSubida(s3Key, PDF)),
    method: "PUT",
    headers: { "Content-Type": PDF },
    expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  };
}

/** Confirma la subida: comprueba lo que de verdad se subió, pasa a «procesando» y deja el trabajo en la cola. */
export function complete(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const doc = await aliveDoc(tx, id, true);
    if (doc.status !== "uploading") throw new ApiErr(409, "invalid_state", "El documento ya se confirmó.");
    let head;
    try {
      head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: doc.s3Key }));
    } catch {
      throw new ApiErr(409, "invalid_state", "El PDF todavía no se subió.");
    }
    // La URL firmada no ata tipo ni tamaño: si no cuadra se borra y se rechaza (como las imágenes).
    const bad =
      head.ContentType !== PDF
        ? invalid({ file: "el archivo subido no es un PDF" })
        : (head.ContentLength ?? Infinity) > Math.min(doc.bytes, MAX_BYTES)
          ? new ApiErr(413, "too_large", "El PDF subido es más grande de lo declarado o supera los 100 MB.")
          : null;
    if (bad) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: doc.s3Key }));
      throw bad;
    }
    // Antes de confirmar: si la copia local falla, la transacción se deshace y la subida se puede confirmar de nuevo.
    await espejar(doc.s3Key, head.ETag);
    await tx.update(documents).set({ status: "processing" }).where(eq(documents.id, id));
    // Dentro de la transacción: si la cola falla, el documento sigue en «subiendo» y se puede confirmar de nuevo.
    await enviar(PDF_QUEUE, message(doc));
    return { status: "processing" as const };
  });
}

/** Documentos de una Sala (ajena → 404) o todos, los más nuevos primero. */
export function list(userId: string, subjectId?: string) {
  return withUser(userId, async (tx) => {
    await assertSubject(tx, subjectId);
    const rows = await select(tx)
      .where(and(subjectId ? inSubject(readings.id, subjectId) : undefined, alive))
      .orderBy(desc(documents.createdAt));
    return rows.map(toDocument);
  });
}

export function get(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const [row] = await select(tx).where(and(eq(documents.id, id), alive));
    if (!row) throw notFound();
    return toDocument(row);
  });
}

/** Enlace firmado de lectura (vence en 15 min), para responder con 302. */
export function fileUrl(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const doc = await aliveDoc(tx, id);
    if (doc.status === "uploading") throw new ApiErr(409, "invalid_state", "El PDF todavía no se subió.");
    return paraNavegador(await urlLectura(doc.s3Key));
  });
}

const sinVectores = and(
  eq(documents.status, "ready"),
  or(
    inArray(documents.vectors, ["no_key", "error"]),
    and(eq(documents.vectors, "pending"), lt(documents.updatedAt, sql`now() - make_interval(secs => ${PARADO_MS / 1000})`)),
  ),
  alive,
);

/** Vuelve a pedir los vectores que falten de los PDF que cumplen `cual`; siguen listos mientras tanto. Se envía después
 *  de confirmar el cambio: el worker nunca lee el estado anterior. Si la cola falla, quedan en error, con «Reintentar». */
async function pedirVectores(userId: string, cual?: SQL) {
  const docs = await withUser(userId, (tx) =>
    tx.update(documents).set({ vectors: "pending", errorMessage: null, attempts: 0 }).where(and(sinVectores, cual)).returning(),
  );
  for (const doc of docs)
    await enviar(PDF_QUEUE, message(doc)).catch((e) => {
      console.error(`[documentos] ${doc.id}: no se pudo volver a la cola`, e);
      return withUser(userId, (tx) =>
        tx
          .update(documents)
          .set({ vectors: "error", errorMessage: "No se pudo empezar a preparar para el asistente. Inténtalo otra vez." })
          // Con attempts > 0 ya lo tomó un worker, por un mensaje anterior que seguía en la cola: no se le corta.
          .where(and(eq(documents.id, doc.id), eq(documents.vectors, "pending"), eq(documents.attempts, 0))),
      );
    });
  return docs.length;
}

/** Al guardar una clave: cada PDF listo sin vectores vuelve a la cola. */
export const reanudarVectores = (userId: string) => pedirVectores(userId);

/** Reintento manual: desde «error» vuelve a «procesando»; un PDF listo sin vectores solo los vuelve a pedir. */
export async function retry(userId: string, id: string) {
  if (await pedirVectores(userId, eq(documents.id, id))) return { status: "ready" as const };
  return withUser(userId, async (tx) => {
    const doc = await aliveDoc(tx, id, true);
    if (doc.status !== "error") throw new ApiErr(409, "invalid_state", "Solo se reintenta un documento con error.");
    await tx.update(documents).set({ status: "processing", errorMessage: null, attempts: 0, progress: 0 }).where(eq(documents.id, id));
    await enviar(PDF_QUEUE, message(doc));
    return { status: "processing" as const };
  });
}

/** Papelera: el PDF y su libro. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    await lockUser(tx, userId); // papelera: en fila con quien escribe enlaces
    await aliveDoc(tx, id);
    await trash(tx, id);
  });
}

/** Manda a la papelera un PDF vivo con su libro. Quien llama ya tomó lockUser. */
export async function trash(tx: Tx, id: string) {
  const deletedAt = new Date().toISOString();
  await loosen(tx, eq(pages.readingId, readingOfDocument(sql`${id}::uuid`))); // antes de borrar el libro: sus cuadernos se quedan, sueltos
  await tx.update(documents).set({ deletedAt }).where(eq(documents.id, id));
  await tx.update(readings).set({ deletedAt }).where(and(eq(readings.documentId, id), isNull(readings.deletedAt)));
  // Sus subrayados dejan de verse con él: los enlaces a ambos quedan rotos.
  await breakLinksTo(tx, "document", [id]);
  const hls = tx.select({ id: highlights.id }).from(highlights).where(eq(highlights.documentId, id));
  await breakLinksTo(tx, "highlight", hls.getSQL());
  // Las notas de sus subrayados también (como highlights.remove): sin el documento no tienen lugar.
  await tx.update(notes).set({ deletedAt }).where(and(inArray(notes.highlightId, hls), isNull(notes.deletedAt)));
  // Subconsulta, no lista de ids: sin tope de parámetros. Las que ya estaban en la papelera ya tenían sus enlaces rotos.
  await breakLinksTo(tx, "note", tx.select({ id: notes.id }).from(notes).where(inArray(notes.highlightId, hls)).getSQL());
}
