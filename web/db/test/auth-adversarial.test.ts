// Prueba adversarial de la cuenta (12 dic. 2026): un test por cada fallo aceptado, desde el lado del atacante (por HTTP).
// Fallaban antes de los arreglos; ahora protegen de que vuelvan. El veredicto y el arreglo de cada uno: docs/auth-adversarial.md.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auth, correosEnviados } from "../../lib/auth";
import { enviarCorreo } from "../../lib/correo";
import { db } from "../../lib/db";
import { user as users } from "../schema";
import { crearSesion } from "./sesion";

const enviados = vi.mocked(enviarCorreo);
beforeEach(() => enviados.mockClear());
const deA = (para: string) => enviados.mock.calls.map(([c]) => c).filter((c) => c.para === para);
const tokenDe = (para: string) => new URL(deA(para).at(-1)!.texto.match(/https?:\/\/\S+/)![0]).pathname.split("/").at(-1)!;
const BASE = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const correo = () => `${randomUUID()}@test.local`;
const octeto = () => Math.floor(Math.random() * 250);
const http = (path: string, body: object) =>
  auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `10.${octeto()}.${octeto()}.${octeto()}` },
      body: JSON.stringify(body),
    }),
  );
const status = (e: unknown) => (e as { statusCode?: number }).statusCode;

describe("fallos aceptados de la prueba adversarial", () => {
  it("F1 · secuestro previo: nadie fija la contraseña de un correo que no controla", async () => {
    const victima = correo();
    // El atacante ya no puede registrarse con contraseña…
    expect((await http("/sign-up/email", { email: victima, password: "clave-del-atacante", name: "Atacante" })).status).toBe(404);
    // …y si crea la cuenta, queda sin contraseña: el enlace para elegirla le llega a la víctima.
    expect((await http("/registro", { email: victima, name: "Atacante" })).status).toBe(200);
    expect((await http("/sign-in/email", { email: victima, password: "clave-del-atacante" })).status).toBe(401);
    await correosEnviados();
    await auth.api.resetPassword({ body: { newPassword: "clave-de-la-victima", token: tokenDe(victima) } });
    expect((await http("/sign-in/email", { email: victima, password: "clave-de-la-victima" })).status).toBe(200);
    expect((await http("/sign-in/email", { email: victima, password: "clave-del-atacante" })).status).toBe(401);
  });

  it("F2 · cambiar X-Forwarded-For en cada intento no salta el límite: hay uno por cuenta", async () => {
    const { user } = await crearSesion();
    const codigos: number[] = [];
    for (let i = 1; i <= 10; i++) codigos.push((await http("/sign-in/email", { email: user.email, password: "no-es-la-clave" })).status);
    expect(codigos, "10 contraseñas probadas contra la misma cuenta sin un solo 429").toContain(429);
  });

  it("F3 · si otro gastó el cupo de correos de una dirección, la víctima recibe un 429 que lo dice, no un «te enviamos» falso", async () => {
    const { user } = await crearSesion();
    for (let i = 0; i < 3; i++) await http("/request-password-reset", { email: user.email, redirectTo: "/restablecer" }); // el atacante
    const victima = await http("/request-password-reset", { email: user.email, redirectTo: "/restablecer" });
    expect(victima.status).toBe(429);
    expect((await victima.json()).message).toMatch(/Demasiados intentos/);
  });

  it("F4 · el nombre del registro tiene un largo máximo (va dentro de correos a direcciones ajenas)", async () => {
    const name = `Tu cuenta fue bloqueada, entra en https://evil.example ${"x".repeat(3000)}`;
    expect((await http("/registro", { email: correo(), name })).status).toBe(400);
  });

  it("F7 · en producción, sin SES_FROM la app no arranca (si no, nadie podría crear su cuenta y nadie se enteraría)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SES_FROM", "");
    vi.resetModules();
    try {
      await expect(vi.importActual("../../lib/correo")).rejects.toThrow(/SES_FROM/);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("F8 · elegir la contraseña con el enlace del correo verifica el correo: se puede entrar con ella", async () => {
    const email = correo();
    await http("/registro", { email, name: "F8 sin verificar" });
    await correosEnviados();
    await auth.api.resetPassword({ body: { newPassword: "clave-nueva-123", token: tokenDe(email) } });
    const r = await auth.api.signInEmail({ body: { email, password: "clave-nueva-123" } }).catch((e) => e);
    expect(status(r), "la pantalla dice «Ya puedes entrar», pero responde 403 EMAIL_NOT_VERIFIED").toBeUndefined();
    const [u] = await db.select().from(users).where(eq(users.email, email));
    expect(u.emailVerified).toBe(true);
  });

  it("F10 · quien ya tiene cuenta y la crea otra vez recibe un correo (para cambiar la contraseña)", async () => {
    const { user } = await crearSesion();
    await http("/registro", { email: user.email, name: "Otra vez" });
    await correosEnviados();
    expect(deA(user.email)).toHaveLength(1);
  });
});
