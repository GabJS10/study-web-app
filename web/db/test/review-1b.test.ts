// Fallos aceptados de la revisión adversarial de la fase 1b (revisores R3 y R4) en la API del pomodoro.
// Cada prueba FALLA hoy a propósito: documenta el bug hasta que se arregle. Contra study_test (`make test`).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { auth } from "../../lib/auth";
import { db } from "../../lib/db";
import * as focus from "../../lib/focus";
import * as pages from "../../lib/pages";
import * as subjects from "../../lib/subjects";

const id = () => randomUUID();
afterAll(() => db.$client.end());

async function usuario() {
  const { user } = await auth.api.signUpEmail({
    body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "Prueba" },
  });
  return user.id;
}
const materia = async (u: string, name = "Costos") => (await subjects.create(u, { id: id(), name, position: "a0" })).subject;
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
const apiErr = (status: number) => expect.objectContaining({ ok: false, e: expect.objectContaining({ status }) });
const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const sesion = (extra: object = {}) => ({ id: id(), phase: "focus", started_at: hace(30), ended_at: hace(5), completed: true, ...extra });
const hoy = () => new Date().toISOString().slice(0, 10);

describe("fechas y zonas horarias", () => {
  it("[R3-7 / R4-5] tz con desfase (+05:00) o alias que Postgres no conoce → 400, no día invertido ni 500", async () => {
    const u = await usuario();
    await focus.createSession(u, sesion()); // con 0 filas Postgres no llega a fallar
    for (const tz of ["+05:00", "-05:00", "US/Pacific-New"])
      expect(await settle(focus.stats(u, { from: hoy(), to: hoy(), tz })), tz).toEqual(apiErr(400));
  });

  it("[R3-6 / R4-6] el año 0000 → 400, no 500 (sesiones y estadísticas)", async () => {
    const u = await usuario();
    expect(
      await settle(focus.createSession(u, sesion({ started_at: "0000-01-01T00:00:00Z", ended_at: "0000-01-01T01:00:00Z" }))),
    ).toEqual(apiErr(400));
    expect(await settle(focus.stats(u, { from: "0000-01-01", to: "0000-01-05", tz: "UTC" }))).toEqual(apiErr(400));
  });

  it("[R3-8 / R4-7 / R4-18] fechas imposibles o con más precisión que el milisegundo → 400", async () => {
    const u = await usuario();
    for (const [started_at, ended_at] of [
      ["2026-02-30T10:00:00Z", "2026-02-30T10:30:00Z"],
      ["2026-02-31T10:00:00Z", "2026-02-31T10:30:00Z"],
      ["2026-11-29T24:00:00Z", "2026-11-29T24:30:00Z"],
      ["2026-11-29T10:00:00.0001Z", "2026-11-29T10:30:00.0009Z"],
    ])
      expect(await settle(focus.createSession(u, sesion({ started_at, ended_at }))), started_at).toEqual(apiErr(400));
  });
});

describe("sesiones", () => {
  it("[R3-10 / R4-14] una página de otra materia distinta de subject_id → 400", async () => {
    const u = await usuario();
    const a1 = await materia(u, "A1");
    const a2 = await materia(u, "A2");
    const { page } = await pages.create(u, { id: id(), subject_id: a1.id, position: "a0" });
    expect(await settle(focus.createSession(u, sesion({ subject_id: a2.id, page_id: page.id })))).toEqual(apiErr(400));
  });

  it("[R3-5 / R4-9] si la página propia se mandó a la papelera durante la fase, la sesión se guarda igual (sin página)", async () => {
    const u = await usuario();
    const s = await materia(u);
    const { page } = await pages.create(u, { id: id(), subject_id: s.id, position: "a0" });
    await pages.remove(u, page.id);
    const r = await settle(focus.createSession(u, sesion({ subject_id: s.id, page_id: page.id })));
    expect(r.ok).toBe(true);
  });

  it("[R3-5 / R4-8] con el reloj del dispositivo adelantado 10 min, la sesión no se pierde si el cliente manda su hora (client_now)", async () => {
    const u = await usuario();
    const adelanto = 10 * 60_000;
    const enElDispositivo = (min: number) => new Date(Date.now() + adelanto - min * 60_000).toISOString();
    const r = await settle(
      focus.createSession(u, sesion({ started_at: enElDispositivo(25), ended_at: enElDispositivo(0), client_now: enElDispositivo(0) })),
    );
    expect(r.ok).toBe(true);
  });
});

describe("estadísticas", () => {
  it("[R4-17] una materia en la papelera no aparece como fila propia en by_subject", async () => {
    const u = await usuario();
    const s = await materia(u);
    await focus.createSession(u, sesion({ subject_id: s.id }));
    await subjects.remove(u, s.id);
    const dia = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    const st = await focus.stats(u, { from: dia(-1), to: dia(1), tz: "UTC" });
    // Los minutos estudiados siguen contando (si no, la prueba pasaría sin comprobar nada)…
    expect(st.by_subject.reduce((t, b) => t + b.focus_minutes, 0)).toBe(25);
    // …pero sin una fila con el id de la materia borrada (el panel la mostraría como "Sin materia" duplicada).
    expect(st.by_subject.map((b) => b.subject_id)).not.toContain(s.id);
  });
});
