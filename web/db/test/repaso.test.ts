// API de repaso de la fase 6 (flashcards con FSRS y quizzes), contra study_test como study_app (`make test`).
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { auth } from "../../lib/auth";
import { db, withUser } from "../../lib/db";
import * as flashcards from "../../lib/flashcards";
import * as highlights from "../../lib/highlights";
import * as pages from "../../lib/pages";
import * as quizzes from "../../lib/quizzes";
import * as subjects from "../../lib/subjects";
import { flashcards as flashcardsT } from "../schema";
import { insertarPdf } from "./libro";

const id = () => randomUUID();
afterAll(() => db.$client.end());

const usuario = async () =>
  (await auth.api.signUpEmail({ body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "P" } })).user.id;
const materia = async (u: string) => (await subjects.create(u, { id: id(), name: "Costos", position: "a0" })).subject.id;
const pagina = async (u: string, s: string) => (await pages.create(u, { id: id(), subject_id: s, title: "Apuntes", position: "a0" })).page.id;
async function subrayado(u: string, s: string) {
  const docId = id();
  await withUser(u, (tx) =>
    insertarPdf(tx, { id: docId, userId: u, subjectId: s, title: "Libro", fileName: "l.pdf", s3Key: `pdfs/${u}/${docId}.pdf`, bytes: 1, pageCount: 10, status: "ready" }),
  );
  const r = { x1: 0.1, y1: 0.2, x2: 0.4, y2: 0.22, width: 1, height: 1, pageNumber: 3 };
  const h = await highlights.create(u, { id: id(), document_id: docId, page_number: 3, color: "yellow", text: "Costo fijo", position: { boundingRect: r, rects: [r], pageNumber: 3 } });
  return { docId, hId: h.highlight.id };
}
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
const apiErr = (status: number, code?: string) =>
  expect.objectContaining({ ok: false, e: expect.objectContaining({ status, ...(code && { code }) }) });
const tarjeta = (extra: object = {}) => ({ id: id(), front: "¿Qué es un costo fijo?", back: "No cambia con la producción", origin: "ai", ...extra });
const pregunta = (answer = 1) => ({ prompt: "¿Cuál?", options: ["a", "b", "c", "d"], answer, explanation: "Porque sí", quote: "Costo fijo" });

describe("flashcards", () => {
  it("crear con el mismo id da lo mismo; con otros datos, id_conflict; la materia sale del origen", async () => {
    const u = await usuario();
    const s = await materia(u);
    const p = await pagina(u, s);
    const t = tarjeta({ page_id: p });
    const a = await flashcards.create(u, { items: [t] });
    expect(a.created).toBe(true);
    expect(a.items[0]).toMatchObject({ subject_id: s, page_id: p, state: "new", reps: 0, source_trashed: false, source: { title: "Apuntes", page: null } });
    const b = await flashcards.create(u, { items: [t] });
    expect(b.created).toBe(false);
    expect(b.items).toEqual(a.items);
    expect(await settle(flashcards.create(u, { items: [{ ...t, back: "otra" }] }))).toEqual(apiErr(409, "id_conflict"));
  });

  it("más de 20, textos vacíos o largos, o página y subrayado juntos dan 400", async () => {
    const u = await usuario();
    const s = await materia(u);
    const p = await pagina(u, s);
    const { hId } = await subrayado(u, s);
    const bad = [
      { items: Array.from({ length: 21 }, () => tarjeta({ subject_id: s })) },
      { items: [] },
      { items: [tarjeta({ subject_id: s, front: "" })] },
      { items: [tarjeta({ subject_id: s, back: "x".repeat(5000) })] },
      { items: [tarjeta({ page_id: p, highlight_id: hId })] },
      { items: [tarjeta()] }, // sin materia ni origen
      { items: [tarjeta({ subject_id: s, origin: "otro" })] },
    ];
    for (const b of bad) expect(await settle(flashcards.create(u, b))).toEqual(apiErr(400, "validation_error"));
  });

  it("el origen o la materia de otro usuario da 404", async () => {
    const [u, otro] = [await usuario(), await usuario()];
    const s = await materia(otro);
    const p = await pagina(otro, s);
    expect(await settle(flashcards.create(u, { items: [tarjeta({ page_id: p })] }))).toEqual(apiErr(404));
    expect(await settle(flashcards.create(u, { items: [tarjeta({ subject_id: s })] }))).toEqual(apiErr(404));
  });

  it("repaso: «Bien» mueve due hacia adelante y «Otra vez» lo deja hoy; rating 5 o fecha futura dan 400", async () => {
    const u = await usuario();
    const s = await materia(u);
    const [c1, c2] = (await flashcards.create(u, { items: [tarjeta({ subject_id: s }), tarjeta({ subject_id: s })] })).items;
    const now = Date.now(); // no antes de que existan las tarjetas
    const at = new Date(now).toISOString();
    const bien = await flashcards.review(u, c1.id, { id: id(), rating: 3, reviewed_at: at }, now);
    expect(Date.parse(bien.flashcard.due)).toBeGreaterThan(now);
    expect(bien.flashcard).toMatchObject({ reps: 1, state: "learning" });
    // Dos «Bien» más lo pasan a repaso, días después.
    const r2 = await flashcards.review(u, c1.id, { id: id(), rating: 3, reviewed_at: bien.flashcard.due }, Date.parse(bien.flashcard.due));
    expect(Date.parse(r2.flashcard.due) - Date.parse(bien.flashcard.due)).toBeGreaterThan(12 * 3600_000);
    const otra = await flashcards.review(u, c2.id, { id: id(), rating: 1, reviewed_at: at }, now);
    expect(Date.parse(otra.flashcard.due) - now).toBeLessThan(3600_000);

    const revId = id();
    const once = await flashcards.review(u, c2.id, { id: revId, rating: 4, reviewed_at: at }, now);
    expect(await flashcards.review(u, c2.id, { id: revId, rating: 4, reviewed_at: at }, now)).toEqual({ ...once, created: false });
    expect(await settle(flashcards.review(u, c2.id, { id: revId, rating: 2, reviewed_at: at }, now))).toEqual(apiErr(409, "id_conflict"));

    expect(await settle(flashcards.review(u, c2.id, { id: id(), rating: 5, reviewed_at: at }, now))).toEqual(apiErr(400));
    expect(await settle(flashcards.review(u, c2.id, { id: id(), rating: 3, reviewed_at: new Date(now + 3600_000).toISOString() }, now))).toEqual(apiErr(400));
    expect(await settle(flashcards.review(u, c2.id, { id: id(), rating: 3, reviewed_at: "ayer" }, now))).toEqual(apiErr(400));
  });

  it("due=today respeta la zona horaria", async () => {
    const u = await usuario();
    const s = await materia(u);
    const [c] = (await flashcards.create(u, { items: [tarjeta({ subject_id: s })] })).items;
    // 23:30 del 5 de diciembre en Bogotá (UTC-5) = 04:30 del 6 en UTC.
    await withUser(u, (tx) => tx.update(flashcardsT).set({ due: "2026-12-06T04:30:00Z" }).where(eq(flashcardsT.id, c.id)));
    const now = new Date("2026-12-05T20:00:00Z"); // 15:00 en Bogotá, 20:00 en UTC: el mismo día en las dos
    const ids = async (tz: string) => (await flashcards.list(u, { due: "today", tz }, now)).items.map((x) => x.id);
    expect(await ids("America/Bogota")).toEqual([c.id]);
    expect(await ids("UTC")).toEqual([]);
    expect(await flashcards.dueCount(u, { tz: "America/Bogota" }, now)).toEqual({ count: 1, by_subject: [{ subject_id: s, count: 1 }] });
    expect(await settle(flashcards.list(u, { due: "today", tz: "Marte/Olympus" }, now))).toEqual(apiErr(400));
  });

  it("lo de otro usuario no se ve ni se califica; las tarjetas en la papelera no salen; el origen en la papelera se marca", async () => {
    const [u, otro] = [await usuario(), await usuario()];
    const s = await materia(u);
    const { hId } = await subrayado(u, s);
    const [c, borrada] = (await flashcards.create(u, { items: [tarjeta({ highlight_id: hId }), tarjeta({ subject_id: s })] })).items;
    expect(c.subject_id).toBe(s);
    expect(c.source).toEqual({ title: "Libro", page: 3 });
    expect(borrada.source).toBeNull();
    await flashcards.remove(u, borrada.id);
    expect((await flashcards.list(u, {})).items.map((x) => x.id)).toEqual([c.id]);

    expect((await flashcards.list(otro, {})).items).toEqual([]);
    expect(await settle(flashcards.review(otro, c.id, { id: id(), rating: 3, reviewed_at: new Date().toISOString() }))).toEqual(apiErr(404));
    expect(await settle(flashcards.update(otro, c.id, { front: "x" }))).toEqual(apiErr(404));
    expect(await settle(flashcards.remove(otro, c.id))).toEqual(apiErr(404));

    await highlights.remove(u, hId);
    const [after] = (await flashcards.list(u, {})).items;
    expect(after).toMatchObject({ id: c.id, source_trashed: true });
    expect(await flashcards.update(u, c.id, { back: "Nueva" })).toMatchObject({ back: "Nueva", source_trashed: true });

    await subjects.remove(u, s); // las tarjetas siguen, sin materia
    expect((await flashcards.list(u, {})).items).toMatchObject([{ id: c.id, subject_id: null }]);
  });
});

describe("arreglos de la revisión (fase 6)", () => {
  it("el cursor lleva (due, id): calificar o borrar la última tarjeta de la página 1 no vacía la página 2", async () => {
    const u = await usuario();
    const s = await materia(u);
    for (let i = 0; i < 3; i++) await flashcards.create(u, { items: Array.from({ length: 17 }, () => tarjeta({ subject_id: s })) });
    const p1 = await flashcards.list(u, { due: "today", tz: "UTC" });
    expect(p1.items).toHaveLength(50);
    expect(p1.next_cursor).toBeTruthy();
    const ultima = p1.items.at(-1)!;
    await flashcards.review(u, ultima.id, { id: id(), rating: 4, reviewed_at: new Date().toISOString() });
    const p2 = await flashcards.list(u, { due: "today", tz: "UTC", cursor: p1.next_cursor! });
    expect(p2.items).toHaveLength(1);
    await flashcards.remove(u, ultima.id);
    expect((await flashcards.list(u, { due: "today", tz: "UTC", cursor: p1.next_cursor! })).items).toHaveLength(1);
    expect(await settle(flashcards.list(u, { cursor: "no-es-un-cursor" }))).toEqual(apiErr(400, "validation_error"));
  });

  it("reviewed_at anterior a la creación de la tarjeta da 400", async () => {
    const u = await usuario();
    const s = await materia(u);
    const [t] = (await flashcards.create(u, { items: [tarjeta({ subject_id: s })] })).items;
    const r = await settle(flashcards.review(u, t.id, { id: id(), rating: 3, reviewed_at: "2001-01-01T00:00:00Z" }));
    expect(r).toEqual(apiErr(400, "validation_error"));
  });
});

describe("quizzes", () => {
  it("el servidor calcula el puntaje; answers con otro largo da 400; idempotente por id", async () => {
    const u = await usuario();
    const s = await materia(u);
    const p = await pagina(u, s);
    const body = { id: id(), title: "Costos", page_id: p, questions: [pregunta(1), pregunta(2)] };
    const { quiz, created } = await quizzes.create(u, body);
    expect(created).toBe(true);
    expect(quiz).toMatchObject({ subject_id: s, page_id: p, last_attempt: null });
    expect((await quizzes.create(u, body)).created).toBe(false);
    expect(await settle(quizzes.create(u, { ...body, title: "Otro" }))).toEqual(apiErr(409, "id_conflict"));

    const aId = id();
    const r = await quizzes.attempt(u, quiz.id, { id: aId, answers: [1, 0], score: 2 });
    expect(r).toMatchObject({ score: 1, total: 2, correct: [1, 2], created: true });
    expect((await quizzes.attempt(u, quiz.id, { id: aId, answers: [1, 0] })).created).toBe(false);
    expect(await settle(quizzes.attempt(u, quiz.id, { id: id(), answers: [1] }))).toEqual(apiErr(400));
    expect(await settle(quizzes.attempt(u, quiz.id, { id: id(), answers: [1, 4] }))).toEqual(apiErr(400));
    expect((await quizzes.get(u, quiz.id)).last_attempt).toMatchObject({ score: 1, total: 2 });
    expect((await quizzes.list(u, { subject_id: s })).items).toEqual([expect.objectContaining({ id: quiz.id, question_count: 2 })]);
  });

  it("preguntas inválidas dan 400; lo ajeno da 404; la papelera lo oculta", async () => {
    const [u, otro] = [await usuario(), await usuario()];
    const s = await materia(u);
    const bad = [[], Array.from({ length: 11 }, () => pregunta()), [{ ...pregunta(), options: ["a", "b", "c"] }], [{ ...pregunta(), answer: 4 }], [{ ...pregunta(), options: ["a", "", "c", "d"] }]];
    for (const questions of bad) expect(await settle(quizzes.create(u, { id: id(), title: "Q", subject_id: s, questions }))).toEqual(apiErr(400));
    const { quiz } = await quizzes.create(u, { id: id(), title: "Q", subject_id: s, questions: [pregunta()] });
    expect(await settle(quizzes.get(otro, quiz.id))).toEqual(apiErr(404));
    expect(await settle(quizzes.attempt(otro, quiz.id, { id: id(), answers: [1] }))).toEqual(apiErr(404));
    expect(await settle(quizzes.create(otro, { id: id(), title: "Q", subject_id: s, questions: [pregunta()] }))).toEqual(apiErr(404));
    await quizzes.remove(u, quiz.id);
    expect(await settle(quizzes.get(u, quiz.id))).toEqual(apiErr(404));
    expect((await quizzes.list(u, {})).items).toEqual([]);
  });
});
