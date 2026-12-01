// API del pomodoro (fase 1b), contra la base de `make test` como study_app.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as getStats } from "../../app/api/v1/focus-sessions/stats/route";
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
const materia = async (u: string) => (await subjects.create(u, { id: id(), name: "Costos", position: "a0" })).subject;
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
const apiErr = (status: number) => expect.objectContaining({ ok: false, e: expect.objectContaining({ status }) });

const AJUSTES = {
  focus_minutes: 50,
  short_break_minutes: 10,
  long_break_minutes: 20,
  cycles_before_long: 3,
  sound_mix: [{ sound_id: "rain", volume: 0.6 }, { sound_id: "brown", volume: 0.2 }],
  mute_on_breaks: true,
};

describe("ajustes", () => {
  it("sin fila devuelve los valores por defecto y no crea nada", async () => {
    const u = await usuario();
    expect(await focus.getSettings(u)).toEqual({
      focus_minutes: 25,
      short_break_minutes: 5,
      long_break_minutes: 15,
      cycles_before_long: 4,
      sound_mix: [],
      mute_on_breaks: false,
    });
  });

  it("PUT guarda y GET devuelve lo guardado; otro usuario no lo ve", async () => {
    const u = await usuario();
    expect(await focus.putSettings(u, AJUSTES)).toEqual(AJUSTES);
    expect(await focus.getSettings(u)).toEqual(AJUSTES);
    expect((await focus.getSettings(await usuario())).focus_minutes).toBe(25);
  });

  it("rangos inválidos, decimales, texto y null → 400 con los campos", async () => {
    const u = await usuario();
    for (const [k, v] of [
      ["focus_minutes", 0],
      ["focus_minutes", 181],
      ["focus_minutes", 25.5],
      ["focus_minutes", "25"],
      ["short_break_minutes", null],
      ["long_break_minutes", 121],
      ["cycles_before_long", 13],
      ["mute_on_breaks", "sí"],
      ["sound_mix", "rain"],
    ] as const)
      expect(await settle(focus.putSettings(u, { ...AJUSTES, [k]: v })), `${k}=${String(v)}`).toEqual(
        expect.objectContaining({ ok: false, e: expect.objectContaining({ status: 400, details: { fields: expect.objectContaining({ [k]: expect.any(String) }) } }) }),
      );
    expect(await settle(focus.putSettings(u, {}))).toEqual(apiErr(400));
  });

  it("sound_mix: id inexistente, repetido, volumen fuera de 0–1 o más de 5 → 400", async () => {
    const u = await usuario();
    const mal = [
      [{ sound_id: "trueno", volume: 0.5 }],
      [{ sound_id: "rain", volume: 0.5 }, { sound_id: "rain", volume: 0.2 }],
      [{ sound_id: "rain", volume: 1.5 }],
      [{ sound_id: "rain", volume: -0.1 }],
      [{ sound_id: "rain", volume: "0.5" }],
      [null],
      Array.from({ length: 6 }, () => ({ sound_id: "rain", volume: 0.1 })),
    ];
    for (const sound_mix of mal)
      expect(await settle(focus.putSettings(u, { ...AJUSTES, sound_mix })), JSON.stringify(sound_mix)).toEqual(apiErr(400));
    // Los 5 sonidos a la vez, con volúmenes 0 y 1, sí valen.
    const todos = ["white", "brown", "rain", "cafe", "forest"].map((sound_id, i) => ({ sound_id, volume: i % 2 }));
    expect((await focus.putSettings(u, { ...AJUSTES, sound_mix: todos })).sound_mix).toEqual(todos);
  });
});

describe("sonidos", () => {
  it("los 5 en orden; url solo para las grabaciones", async () => {
    const items = await focus.listSounds(await usuario());
    expect(items.map((s) => s.id)).toEqual(["white", "brown", "rain", "cafe", "forest"]);
    expect(items.find((s) => s.id === "white")).toEqual({ id: "white", name: "Ruido blanco", kind: "generated" });
    expect(items.find((s) => s.id === "rain")).toMatchObject({ kind: "file", url: "/sounds/rain.m4a" });
  });
});

describe("sesiones", () => {
  const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const sesion = (extra: object = {}) => ({ id: id(), phase: "focus", started_at: hace(30), ended_at: hace(5), completed: true, ...extra });

  it("POST idempotente: mismo id y datos → lo mismo (created false); otros datos → id_conflict", async () => {
    const u = await usuario();
    const s = await materia(u);
    const body = sesion({ subject_id: s.id });
    const a = await focus.createSession(u, body);
    const b = await focus.createSession(u, body);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(await settle(focus.createSession(u, { ...body, completed: false }))).toEqual(
      expect.objectContaining({ ok: false, e: expect.objectContaining({ status: 409, code: "id_conflict" }) }),
    );
  });

  it("fechas inválidas: fin antes del inicio, en el futuro, más de 12 h o no ISO → 400", async () => {
    const u = await usuario();
    const mismo = hace(5); // una sola lectura del reloj: con dos, un ms de diferencia haría la sesión válida
    for (const extra of [
      { started_at: mismo, ended_at: mismo },
      { started_at: hace(5), ended_at: hace(10) },
      { started_at: hace(5), ended_at: new Date(Date.now() + 10 * 60_000).toISOString() },
      { started_at: hace(13 * 60), ended_at: hace(5) },
      { started_at: "ayer", ended_at: hace(5) },
      { started_at: "2026-11-30", ended_at: hace(5) },
      { phase: "siesta" },
      { completed: "true" },
    ])
      expect(await settle(focus.createSession(u, sesion(extra))), JSON.stringify(extra)).toEqual(apiErr(400));
    // Dentro de la tolerancia de reloj (5 min) sí vale.
    expect((await focus.createSession(u, sesion({ ended_at: new Date(Date.now() + 60_000).toISOString() }))).created).toBe(true);
  });

  it("materia o página de otro usuario → 404", async () => {
    const a = await usuario();
    const b = await usuario();
    const s = await materia(a);
    const { page } = await pages.create(a, { id: id(), subject_id: s.id, position: "a0" });
    expect(await settle(focus.createSession(b, sesion({ subject_id: s.id })))).toEqual(apiErr(404));
    expect(await settle(focus.createSession(b, sesion({ page_id: page.id })))).toEqual(apiErr(404));
  });
});

describe("estadísticas", () => {
  it("por día en la zona del usuario: una sesión a las 23:30 de Bogotá cuenta ese día, no el siguiente (UTC)", async () => {
    const u = await usuario();
    const s = await materia(u);
    // 29 nov. 23:30–23:55 en Bogotá (UTC-5) = 30 nov. 04:30–04:55 UTC.
    await focus.createSession(u, {
      id: id(), phase: "focus", completed: true, subject_id: s.id,
      started_at: "2026-11-30T04:30:00.000Z", ended_at: "2026-11-30T04:55:00.000Z",
    });
    // Los descansos no suman minutos de enfoque.
    await focus.createSession(u, {
      id: id(), phase: "short_break", completed: true,
      started_at: "2026-11-30T05:00:00.000Z", ended_at: "2026-11-30T05:05:00.000Z",
    });
    const bogota = await focus.stats(u, { from: "2026-11-29", to: "2026-11-30", tz: "America/Bogota" });
    expect(bogota.by_day).toEqual([{ date: "2026-11-29", focus_minutes: 25 }]);
    expect(bogota.by_subject).toEqual([{ subject_id: s.id, focus_minutes: 25 }]);
    const utc = await focus.stats(u, { from: "2026-11-29", to: "2026-11-30", tz: "UTC" });
    expect(utc.by_day).toEqual([{ date: "2026-11-30", focus_minutes: 25 }]);
  });

  it("parámetros inválidos → 400", async () => {
    const u = await usuario();
    for (const q of [
      { from: "2026-11-30", to: "2026-12-01", tz: "Marte/Olympus" },
      { from: "30/11/2026", to: "2026-12-01" },
      { from: "2026-12-02", to: "2026-12-01" },
      { from: "2025-01-01", to: "2026-12-01" },
      { from: "2026-02-30", to: "2026-03-01" },
      { to: "2026-12-01" },
    ])
      expect(await settle(focus.stats(u, q)), JSON.stringify(q)).toEqual(apiErr(400));
  });

  it("HTTP: lee from, to y tz de la URL; sin sesión → 401", async () => {
    const r = await getStats(new Request("http://localhost/api/v1/focus-sessions/stats?from=2026-11-30&to=2026-12-01"));
    expect(r.status).toBe(401);
    const res = await auth.api.signUpEmail({
      body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "Prueba" },
      asResponse: true,
    });
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const ok = await getStats(
      new Request("http://localhost/api/v1/focus-sessions/stats?from=2026-11-30&to=2026-12-01&tz=America/Bogota", { headers: { cookie } }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ by_day: [], by_subject: [] });
  });
});
