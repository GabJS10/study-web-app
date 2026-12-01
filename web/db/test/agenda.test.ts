// API de la agenda (fase 2): tareas, exámenes y lecturas, contra study_test como study_app (`make test`).
import { randomUUID } from "node:crypto";
import { v7 } from "uuid";
import { afterAll, describe, expect, it } from "vitest";
import { GET as getTasksRoute, POST as postTasksRoute } from "../../app/api/v1/tasks/route";
import { auth } from "../../lib/auth";
import { db, withUser } from "../../lib/db";
import * as readings from "../../lib/readings";
import * as subjects from "../../lib/subjects";
import * as tasks from "../../lib/tasks";
import { documents } from "../schema";

const id = () => randomUUID();
afterAll(() => db.$client.end());

async function usuario() {
  const { user } = await auth.api.signUpEmail({
    body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "Prueba" },
  });
  return user.id;
}
const materia = async (u: string) => (await subjects.create(u, { id: id(), name: "Costos", position: "a0" })).subject;
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
const apiErr = (status: number, code?: string) =>
  expect.objectContaining({ ok: false, e: expect.objectContaining({ status, ...(code && { code }) }) });
const tarea = (extra: object = {}) => ({ id: id(), kind: "task", title: "Ejercicios 3 a 7", position: "a0", ...extra });
const lectura = (extra: object = {}) => ({ id: id(), title: "Cap. 4", position: "a0", ...extra });

async function documento(u: string, subjectId: string) {
  const docId = id();
  await withUser(u, (tx) =>
    tx.insert(documents).values({ id: docId, userId: u, subjectId, title: "cap4", fileName: "cap4.pdf", s3Key: `pdfs/${u}/${docId}.pdf`, bytes: 10 }),
  );
  return docId;
}

describe("tareas y exámenes", () => {
  it("POST idempotente: mismo id y datos → lo mismo; otros datos → id_conflict", async () => {
    const u = await usuario();
    const body = tarea({ kind: "exam", due_date: "2026-12-03", due_time: "10:00" });
    const a = await tasks.create(u, body);
    const b = await tasks.create(u, body);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(b.task).toEqual(a.task);
    expect(a.task).toMatchObject({ kind: "exam", status: "todo", due_date: "2026-12-03", due_time: "10:00", subject_id: null, notes: "" });
    expect(await settle(tasks.create(u, { ...body, title: "Otra" }))).toEqual(apiErr(409, "id_conflict"));
  });

  it("lo de otro usuario → 404 en todas las rutas (tarea y materia)", async () => {
    const a = await usuario();
    const b = await usuario();
    const s = await materia(a);
    const { task } = await tasks.create(a, tarea({ subject_id: s.id }));
    expect(await settle(tasks.update(b, task.id, { title: "x" }))).toEqual(apiErr(404));
    expect(await settle(tasks.update(b, task.id, {}))).toEqual(apiErr(404));
    expect(await settle(tasks.remove(b, task.id))).toEqual(apiErr(404));
    expect((await tasks.list(b, {})).items).toEqual([]);
    expect(await settle(tasks.create(b, tarea({ subject_id: s.id })))).toEqual(apiErr(404));
  });

  it("validación: fechas imposibles, hora inválida, hora sin día, texto con NUL, tipo y estado desconocidos → 400", async () => {
    const u = await usuario();
    for (const extra of [
      { due_date: "2026-02-30" },
      { due_date: "0000-01-01" },
      { due_date: "2026-12-03T10:00:00Z" },
      { due_date: "2026-12-03", due_time: "24:00" },
      { due_date: "2026-12-03", due_time: "9:00" },
      { due_time: "10:00" },
      { title: "" },
      { title: "a\u0000b" },
      { kind: "examen" },
      { status: "hecha" },
      { position: "zzz" },
    ])
      expect(await settle(tasks.create(u, tarea(extra))), JSON.stringify(extra)).toEqual(apiErr(400, "validation_error"));
  });

  it("materia propia en la papelera → 400 al crear", async () => {
    const u = await usuario();
    const s = await materia(u);
    await subjects.remove(u, s.id);
    expect(await settle(tasks.create(u, tarea({ subject_id: s.id })))).toEqual(apiErr(400));
  });

  it("PATCH {} devuelve sin cambios; quitar el día quita la hora; hora sin día → 400; DELETE a la papelera", async () => {
    const u = await usuario();
    const { task } = await tasks.create(u, tarea({ due_date: "2026-12-03", due_time: "10:00" }));
    expect(await tasks.update(u, task.id, {})).toEqual(task);
    const sinDia = await tasks.update(u, task.id, { due_date: null });
    expect(sinDia).toMatchObject({ due_date: null, due_time: null });
    expect(await settle(tasks.update(u, task.id, { due_time: "11:00" }))).toEqual(apiErr(400));
    expect(await tasks.update(u, task.id, { status: "done", position: "a1" })).toMatchObject({ status: "done", position: "a1" });
    await tasks.remove(u, task.id);
    expect(await settle(tasks.update(u, task.id, {}))).toEqual(apiErr(404));
    expect((await tasks.list(u, {})).items).toEqual([]);
  });

  it("GET con rango: solo ese rango, por día y hora; filtros por tipo, estado y materia", async () => {
    const u = await usuario();
    const s = await materia(u);
    await tasks.create(u, tarea({ title: "fuera", due_date: "2026-11-30" }));
    await tasks.create(u, tarea({ title: "tarde", due_date: "2026-12-03", due_time: "18:00", subject_id: s.id }));
    await tasks.create(u, tarea({ title: "examen", kind: "exam", due_date: "2026-12-03", due_time: "08:00" }));
    await tasks.create(u, tarea({ title: "sin hora", due_date: "2026-12-01", status: "doing" }));
    const r = await tasks.list(u, { from: "2026-12-01", to: "2026-12-31" });
    expect(r.items.map((t) => t.title)).toEqual(["sin hora", "examen", "tarde"]);
    expect(r.next_cursor).toBeNull();
    expect((await tasks.list(u, { from: "2026-12-01", to: "2026-12-31", kind: "exam" })).items.map((t) => t.title)).toEqual(["examen"]);
    expect((await tasks.list(u, { from: "2026-12-01", to: "2026-12-31", status: "doing" })).items.map((t) => t.title)).toEqual(["sin hora"]);
    expect((await tasks.list(u, { subject_id: s.id })).items.map((t) => t.title)).toEqual(["tarde"]);
  });

  it("GET: rango invertido, de más de 62 días, a medias o con fechas imposibles → 400", async () => {
    const u = await usuario();
    for (const q of [
      { from: "2026-12-31", to: "2026-12-01" },
      { from: "2026-01-01", to: "2026-03-05" }, // 64 días
      { from: "2026-12-01" },
      { from: "2026-02-30", to: "2026-03-01" },
      { status: "x" },
      { kind: "x" },
      { limit: "0" },
      { limit: "1.5" },
      { cursor: "abc" },
    ])
      expect(await settle(tasks.list(u, q)), JSON.stringify(q)).toEqual(apiErr(400, "validation_error"));
    expect((await tasks.list(u, { from: "2026-01-01", to: "2026-03-03" })).items).toEqual([]); // 62 días: vale
  });

  it("GET sin rango pagina por cursor", async () => {
    const u = await usuario();
    // Los ids de la app son UUIDv7 (ordenados por tiempo): el cursor sigue el orden de creación.
    for (let i = 0; i < 5; i++) await tasks.create(u, tarea({ id: v7(), title: `t${i}` }));
    const p1 = await tasks.list(u, { limit: "2" });
    const p2 = await tasks.list(u, { limit: "2", cursor: p1.next_cursor! });
    const p3 = await tasks.list(u, { limit: "2", cursor: p2.next_cursor! });
    expect([...p1.items, ...p2.items, ...p3.items].map((t) => t.title)).toEqual(["t0", "t1", "t2", "t3", "t4"]);
    expect(p3.next_cursor).toBeNull();
  });
});

describe("lecturas", () => {
  it("POST idempotente e id_conflict; valores por defecto", async () => {
    const u = await usuario();
    const body = lectura({ author: "Horngren", total_pages: 38 });
    const a = await readings.create(u, body);
    expect(a.reading).toMatchObject({ status: "to_read", pages_read: 0, total_pages: 38, author: "Horngren", document_id: null });
    expect((await readings.create(u, body)).created).toBe(false);
    expect(await settle(readings.create(u, { ...body, author: "Otro" }))).toEqual(apiErr(409, "id_conflict"));
  });

  it("pages_read negativo, decimal, mayor que el total o como texto → 400", async () => {
    const u = await usuario();
    for (const extra of [
      { total_pages: 38, pages_read: -1 },
      { total_pages: 38, pages_read: 1.5 },
      { total_pages: 38, pages_read: 39 },
      { total_pages: 38, pages_read: "10" },
      { total_pages: 0 },
      { target_date: "2026-02-29" }, // 2026 no es bisiesto
    ])
      expect(await settle(readings.create(u, lectura(extra))), JSON.stringify(extra)).toEqual(apiErr(400, "validation_error"));
    expect((await readings.create(u, lectura({ target_date: "2028-02-29" }))).reading.target_date).toBe("2028-02-29");
    const { reading } = await readings.create(u, lectura({ total_pages: 38, pages_read: 10 }));
    expect(await settle(readings.update(u, reading.id, { total_pages: 5 }))).toEqual(apiErr(400)); // total menor que lo leído
  });

  it("al pasar a leída sin páginas leídas se completan con el total", async () => {
    const u = await usuario();
    const { reading } = await readings.create(u, lectura({ total_pages: 38 }));
    expect(await readings.update(u, reading.id, { status: "done" })).toMatchObject({ status: "done", pages_read: 38 });
    expect((await readings.create(u, lectura({ total_pages: 20, status: "done" }))).reading.pages_read).toBe(20);
    expect((await readings.create(u, lectura({ status: "done" }))).reading.pages_read).toBe(0); // sin total no hay a qué completar
  });

  it("documento y materia: ajenos → 404; propios en la papelera → 400; PATCH {} sin cambios", async () => {
    const a = await usuario();
    const b = await usuario();
    const s = await materia(a);
    const doc = await documento(a, s.id);
    const { reading } = await readings.create(a, lectura({ subject_id: s.id, document_id: doc }));
    expect(await readings.update(a, reading.id, {})).toEqual(reading);
    expect(await settle(readings.create(b, lectura({ document_id: doc })))).toEqual(apiErr(404));
    expect(await settle(readings.update(b, reading.id, { title: "x" }))).toEqual(apiErr(404));
    expect(await settle(readings.remove(b, reading.id))).toEqual(apiErr(404));
    await subjects.remove(a, s.id); // manda también el documento a la papelera
    expect(await settle(readings.create(a, lectura({ document_id: doc })))).toEqual(apiErr(400));
    expect(await settle(readings.create(a, lectura({ subject_id: s.id })))).toEqual(apiErr(400));
  });

  it("GET con rango filtra por target_date; DELETE a la papelera", async () => {
    const u = await usuario();
    await readings.create(u, lectura({ title: "sin fecha" }));
    const { reading } = await readings.create(u, lectura({ title: "con fecha", target_date: "2026-12-10" }));
    expect((await readings.list(u, { from: "2026-12-01", to: "2026-12-31" })).items.map((r) => r.title)).toEqual(["con fecha"]);
    await readings.remove(u, reading.id);
    expect((await readings.list(u, {})).items.map((r) => r.title)).toEqual(["sin fecha"]);
  });
});

describe("HTTP", () => {
  it("POST /tasks: 201 y luego 200 idéntico; GET con rango; origen ajeno → 403", async () => {
    const res = await auth.api.signUpEmail({
      body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "Prueba" },
      asResponse: true,
    });
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const body = JSON.stringify(tarea({ due_date: "2026-12-03" }));
    const post = (origin = "http://localhost:3000") =>
      postTasksRoute(new Request("http://localhost:3000/api/v1/tasks", { method: "POST", headers: { cookie, origin, "content-type": "application/json" }, body }));
    expect((await post()).status).toBe(201);
    expect((await post()).status).toBe(200);
    expect((await post("https://evil.example")).status).toBe(403);
    const r = await getTasksRoute(new Request("http://localhost:3000/api/v1/tasks?from=2026-12-01&to=2026-12-31", { headers: { cookie } }));
    expect(r.status).toBe(200);
    expect((await r.json()).items).toHaveLength(1);
  });
});
