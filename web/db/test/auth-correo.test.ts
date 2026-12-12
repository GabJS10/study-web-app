// Crear la cuenta sin contraseña, elegirla con el enlace del correo y recuperarla (docs/plan-auth.md, bloque B, y
// docs/auth-adversarial.md), contra Better Auth y la base de pruebas. lib/correo.ts va simulado (vitest.setup.ts): los
// enlaces se leen del texto de cada correo. Los correos salen en segundo plano: correosEnviados() espera a que salgan.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auth, correosEnviados } from "../../lib/auth";
import { enviarCorreo } from "../../lib/correo";
import { db } from "../../lib/db";
import { account as accounts, user as users } from "../schema";
import { CLAVE_DE_PRUEBA, crearSesion } from "./sesion";

const enviados = vi.mocked(enviarCorreo);
beforeEach(() => enviados.mockClear());
const BASE = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

const deA = (para: string) => enviados.mock.calls.map(([c]) => c).filter((c) => c.para === para);
/** El enlace del último correo enviado a `para`. */
function enlace(para: string) {
  const c = deA(para).at(-1);
  expect(c, `sin correo para ${para}`).toBeDefined();
  return c!.texto.match(/https?:\/\/\S+/)![0];
}
const tokenDe = (url: string) => new URL(url).pathname.split("/").at(-1)!;
const status = (e: unknown) => (e as { statusCode?: number }).statusCode;
const correo = () => `${randomUUID()}@test.local`;
const http = (path: string, body: object) =>
  auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
      body: JSON.stringify(body),
    }),
  );

describe("crear la cuenta", () => {
  it("pide nombre y correo, sin contraseña: el enlace del correo la elige, verifica el correo y deja entrar", async () => {
    const email = correo();
    expect((await http("/registro", { email, name: "Ana" })).status).toBe(200);
    await correosEnviados();
    expect(deA(email)).toHaveLength(1);
    expect(deA(email)[0]).toMatchObject({ asunto: "Elige tu contraseña" });
    expect(deA(email)[0].texto).toContain("Hola, Ana:");
    const [antes] = await db.select().from(users).where(eq(users.email, email));
    expect(antes.emailVerified).toBe(false);
    expect(await db.select().from(accounts).where(eq(accounts.userId, antes.id))).toHaveLength(0); // sin contraseña

    // El enlace pasa por Better Auth, que comprueba el token y lleva a la pantalla de la app.
    const ida = await auth.handler(new Request(enlace(email)));
    const destino = new URL(ida.headers.get("location")!, BASE);
    expect(destino.pathname).toBe("/restablecer");
    await auth.api.resetPassword({ body: { newPassword: CLAVE_DE_PRUEBA, token: destino.searchParams.get("token")! } });
    const [despues] = await db.select().from(users).where(eq(users.email, email));
    expect(despues.emailVerified).toBe(true);
    await expect(auth.api.signInEmail({ body: { email, password: CLAVE_DE_PRUEBA } })).resolves.toMatchObject({ user: { email } });
  });

  it("por HTTP no hay registro con contraseña (solo el servidor lo usa, en pruebas y scripts)", async () => {
    const res = await http("/sign-up/email", { email: correo(), password: CLAVE_DE_PRUEBA, name: "X" });
    expect(res.status).toBe(404);
  });

  it("responde lo mismo exista o no la cuenta; si existe, el correo sirve para cambiar la contraseña", async () => {
    const { user } = await crearSesion("Eva");
    const nueva = await http("/registro", { email: correo(), name: "Nueva" });
    const existente = await http("/registro", { email: user.email, name: "Otra vez" });
    expect([existente.status, await existente.json()]).toEqual([nueva.status, await nueva.json()]);
    await correosEnviados();
    expect(deA(user.email).map((c) => c.asunto)).toEqual(["Cambia tu contraseña"]);
    const [u] = await db.select().from(users).where(eq(users.email, user.email));
    expect(u.name).toBe("Eva"); // el segundo registro no toca la cuenta
  });

  it("valida el correo y el nombre (vacío o de más de 80 caracteres)", async () => {
    expect((await http("/registro", { email: "no-es-un-correo", name: "A" })).status).toBe(400);
    expect((await http("/registro", { email: correo(), name: "  " })).status).toBe(400);
    expect((await http("/registro", { email: correo(), name: "x".repeat(81) })).status).toBe(400);
  });
});

describe("recuperar la contraseña", () => {
  it("un correo sin cuenta responde igual que uno con cuenta, y no envía nada", async () => {
    const { user } = await crearSesion();
    const sin = await http("/request-password-reset", { email: correo(), redirectTo: "/restablecer" });
    const con = await http("/request-password-reset", { email: user.email, redirectTo: "/restablecer" });
    expect([sin.status, await sin.json()]).toEqual([con.status, await con.json()]);
    await correosEnviados();
    expect(enviados.mock.calls.map(([c]) => c.para)).toEqual([user.email]);
  });

  it("el enlace lleva a /restablecer con el token; cambia la contraseña, cierra las sesiones y no sirve dos veces", async () => {
    const { user, cookie } = await crearSesion("Luis");
    await auth.api.requestPasswordReset({ body: { email: user.email, redirectTo: "/restablecer" } });
    await correosEnviados();
    expect(deA(user.email).map((c) => c.asunto)).toEqual(["Cambia tu contraseña"]);

    const ida = await auth.handler(new Request(enlace(user.email)));
    const destino = new URL(ida.headers.get("location")!, BASE);
    expect(destino.pathname).toBe("/restablecer");
    const token = destino.searchParams.get("token")!;
    expect(token).toBeTruthy();

    await auth.api.resetPassword({ body: { newPassword: "otra-clave-segura-456", token } });
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull(); // sesiones cerradas
    expect(status(await auth.api.signInEmail({ body: { email: user.email, password: CLAVE_DE_PRUEBA } }).catch((e) => e))).toBe(401);
    await expect(auth.api.signInEmail({ body: { email: user.email, password: "otra-clave-segura-456" } })).resolves.toBeDefined();

    const otra = await auth.api.resetPassword({ body: { newPassword: "una-tercera-789", token } }).catch((e) => e);
    expect(status(otra)).toBe(400);
  });

  it("menos de 8 caracteres no vale", async () => {
    const { user } = await crearSesion();
    await auth.api.requestPasswordReset({ body: { email: user.email, redirectTo: "/restablecer" } });
    await correosEnviados();
    const err = await auth.api.resetPassword({ body: { newPassword: "corta", token: tokenDe(enlace(user.email)) } }).catch((e) => e);
    expect(status(err)).toBe(400);
  });
});

describe("cupos que no dependen de la IP", () => {
  it("correos: como mucho 3 cada 10 minutos a una dirección; el cuarto pedido recibe 429 (no un «te enviamos» falso)", async () => {
    const email = correo();
    for (let i = 0; i < 3; i++) expect((await http("/request-password-reset", { email, redirectTo: "/restablecer" })).status).toBe(200);
    expect((await http("/request-password-reset", { email, redirectTo: "/restablecer" })).status).toBe(429);
    // Cuenta igual exista o no la cuenta: el 429 no delata nada. Y lo comparten recuperar y crear la cuenta.
    expect((await http("/registro", { email, name: "Otro" })).status).toBe(429);
  });

  it("crear la cuenta cobra una sola vez: el alta y dos reenvíos salen; el cuarto, 429", async () => {
    const email = correo();
    const codigos = [];
    for (let i = 0; i < 4; i++) codigos.push((await http("/registro", { email, name: "Ana" })).status);
    expect(codigos).toEqual([200, 200, 200, 429]);
    await correosEnviados();
    expect(deA(email)).toHaveLength(3);
  });

  it("los enlaces de verificación del flujo anterior ya no verifican nada", async () => {
    const res = await auth.handler(new Request(`${BASE}/api/auth/verify-email?token=cualquiera&callbackURL=%2Fapp`));
    expect(res.status).toBe(404);
  });

  it("entrar: como mucho 5 intentos cada 10 minutos por cuenta, aunque cambie la IP", async () => {
    const { user } = await crearSesion(); // entra por auth.api: no cuenta, los cupos son para lo que llega por HTTP
    const codigos = [];
    for (let i = 0; i < 6; i++) codigos.push((await http("/sign-in/email", { email: user.email, password: "no-es" })).status);
    expect(codigos).toEqual([401, 401, 401, 401, 401, 429]);
  });
});

describe("la migración 0010", () => {
  it("una identidad de un proveedor se une a una sola cuenta", async () => {
    const [a, b] = [await crearSesion(), await crearSesion()];
    const sub = randomUUID();
    const fila = (userId: string) => ({ id: randomUUID(), accountId: sub, providerId: "google", userId, updatedAt: new Date().toISOString() });
    await db.insert(accounts).values(fila(a.user.id));
    await expect(db.insert(accounts).values(fila(b.user.id))).rejects.toThrow();
  });
});
