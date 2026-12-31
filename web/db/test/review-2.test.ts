// Fallos aceptados de la revisión adversarial de la fase 2 (revisores R5 y R6) en la API de la agenda.
// Cada prueba FALLA hoy a propósito: documenta el bug hasta que se arregle. Contra study_test (`make test`).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { auth } from "../../lib/auth";
import { db } from "../../lib/db";
import { ApiErr } from "../../lib/http";
import * as readings from "../../lib/readings";
import * as subjects from "../../lib/subjects";
import * as tasks from "../../lib/tasks";

const id = () => randomUUID();
afterAll(() => db.$client.end());

async function usuario() {
  const { user } = await auth.api.signUpEmail({
    body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "Prueba" },
  });
  return user.id;
}
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
const apiErr = (status: number) => expect.objectContaining({ ok: false, e: expect.objectContaining({ status }) });
const lectura = async (u: string, extra: object = {}) =>
  (await readings.create(u, { id: id(), title: "Libro", position: "a0", total_pages: 1000, ...extra })).reading;
const leer = async (u: string, rid: string) => (await readings.list(u, {})).items.find((r) => r.id === rid)!;
/** Un 500 sería cualquier error que no es ApiErr 400/409. */
const controlado = (r: { ok: boolean; e?: unknown }) => r.ok || (r.e instanceof ApiErr && [400, 409].includes(r.e.status));

describe("concurrencia en PATCH", () => {
  it("[R5-3 / R6-4] un PATCH de solo título no pisa pages_read de otro PATCH simultáneo", async () => {
    const u = await usuario();
    for (let i = 1; i <= 20; i++) {
      const r = await lectura(u);
      await Promise.all([readings.update(u, r.id, { pages_read: i }), readings.update(u, r.id, { title: `t${i}` })]);
      expect((await leer(u, r.id)).pages_read, `intento ${i}`).toBe(i);
    }
  });

  it("[R5-4 / R6-5] dos PATCH simultáneos que chocan nunca dan 500 (lecturas y tareas)", async () => {
    const u = await usuario();
    for (let i = 0; i < 15; i++) {
      const r = await lectura(u, { pages_read: 10 });
      const res = await Promise.all([
        settle(readings.update(u, r.id, { total_pages: 100 })),
        settle(readings.update(u, r.id, { pages_read: 500 })),
      ]);
      expect(res.every(controlado), `lecturas, intento ${i}`).toBe(true);
      const { task } = await tasks.create(u, { id: id(), kind: "task", title: "T", position: "a0", due_date: "2026-12-10" });
      const res2 = await Promise.all([
        settle(tasks.update(u, task.id, { due_date: null })),
        settle(tasks.update(u, task.id, { due_time: "10:00" })),
      ]);
      expect(res2.every(controlado), `tareas, intento ${i}`).toBe(true);
    }
  });
});

describe("validación", () => {
  it("[R5-9 / R6-10] PATCH con un cuerpo que no es un objeto → 400", async () => {
    const u = await usuario();
    const { task } = await tasks.create(u, { id: id(), kind: "task", title: "T", position: "a0" });
    for (const body of ["hola", null, [1, 2]])
      expect(await settle(tasks.update(u, task.id, body)), JSON.stringify(body)).toEqual(apiErr(400));
  });

  it("[R5-10] en una lectura «leída», PATCH {pages_read: 0} no se ignora en silencio", async () => {
    const u = await usuario();
    const r = await lectura(u, { total_pages: 300, status: "done" });
    const res = await settle(readings.update(u, r.id, { pages_read: 0 }));
    expect(res.ok ? (await leer(u, r.id)).pages_read === 0 : (res.e as ApiErr).status === 400).toBe(true);
  });

  it("[R5-11 / R6-9] los años 0001 a 0099 son fechas reales", async () => {
    const u = await usuario();
    for (const due_date of ["0099-12-31", "0001-01-01", "0050-02-28"])
      expect((await settle(tasks.create(u, { id: id(), kind: "task", title: "T", position: "a0", due_date }))).ok, due_date).toBe(true);
  });
});

describe("papelera", () => {
  it("[R5-8 / R6-10] al mandar una materia a la papelera, sus tareas y lecturas no quedan vivas apuntando a ella", async () => {
    const u = await usuario();
    const { subject } = await subjects.create(u, { id: id(), name: "Costos", position: "a0" });
    await tasks.create(u, { id: id(), kind: "exam", title: "Parcial", position: "a0", subject_id: subject.id });
    await lectura(u, { subject_ids: [subject.id] });
    expect((await readings.list(u, { subject_id: subject.id })).items).toHaveLength(1);
    await subjects.remove(u, subject.id);
    expect((await tasks.list(u, {})).items.some((t) => t.subject_id === subject.id)).toBe(false);
    expect((await readings.list(u, {})).items.some((r) => r.subject_ids.includes(subject.id))).toBe(false);
  });
});
