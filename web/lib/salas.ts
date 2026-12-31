// De quién es cada cosa (docs/plan-lectores.md): un libro (`readings`) está en varias Salas (`subjects`) o en ninguna, y lo
// que nace de un subrayado o de un cuaderno es de su libro. Trozos de SQL para usarlos dentro de una consulta con RLS.
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

type Expr = SQL | SQLWrapper;

/** Id del libro vivo de un PDF. */
export const readingOfDocument = (documentId: Expr) =>
  sql`(select r_.id from readings r_ where r_.document_id = ${documentId} and r_.deleted_at is null)`;

/** Id del libro del que sale una tarjeta o un quiz: el del subrayado, o el del cuaderno. */
export const readingOfSource = (t: { highlightId: Expr; pageId: Expr }) => sql`coalesce(
  (select r_.id from highlights h_ join readings r_ on r_.document_id = h_.document_id and r_.deleted_at is null where h_.id = ${t.highlightId}),
  (select p_.reading_id from pages p_ where p_.id = ${t.pageId}))`;

/** ¿El libro está en esa Sala? */
export const inSubject = (readingId: Expr, subjectId: string) =>
  sql`exists (select 1 from subject_readings sr_ where sr_.subject_id = ${subjectId} and sr_.reading_id = ${readingId})`;

/** La primera Sala viva del libro, para mostrar un solo color y nombre; null si no está en ninguna. */
export const firstSubject = (readingId: Expr) => sql<string | null>`(
  select s_.id from subject_readings sr_ join subjects s_ on s_.id = sr_.subject_id and s_.deleted_at is null
  where sr_.reading_id = ${readingId} order by s_.position, s_.id limit 1)`;

/** Todas las Salas vivas del libro, en su orden. */
export const subjectsOf = (readingId: Expr) => sql<string[]>`(
  select coalesce(json_agg(s_.id order by s_.position, s_.id), '[]'::json) from subject_readings sr_
  join subjects s_ on s_.id = sr_.subject_id and s_.deleted_at is null where sr_.reading_id = ${readingId})`;
