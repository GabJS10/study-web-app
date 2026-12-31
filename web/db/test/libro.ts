// Un PDF con su libro, como los deja la subida, para las pruebas que no pasan por S3.
import type { Tx } from "../../lib/db";
import { documents, readings, subjectReadings } from "../schema";

type Fila = typeof documents.$inferInsert & { id: string; subjectId?: string };

export async function insertarPdf(tx: Tx, { subjectId, ...d }: Fila) {
  await tx.insert(documents).values(d);
  await tx.insert(readings).values({ id: d.id, userId: d.userId, documentId: d.id, title: d.title, position: "a0" });
  if (subjectId) await tx.insert(subjectReadings).values({ userId: d.userId, subjectId, readingId: d.id });
}
