// Verificar el correo y recuperar la contraseña (docs/plan-auth.md, bloque B), contra Better Auth y la base de pruebas.
// lib/correo.ts va simulado (vitest.setup.ts): los enlaces se leen del texto de cada correo.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "../../lib/auth";
import { enviarCorreo } from "../../lib/correo";
import { db } from "../../lib/db";
import { user as users } from "../schema";
import { CLAVE_DE_PRUEBA, crearSesion } from "./sesion";

const enviados = vi.mocked(enviarCorreo);
beforeEach(() => enviados.mockClear());

/** Los correos salen en segundo plano (lib/auth.ts): espera a que lleguen `n` a `para`. */
const llegan = (para: string, n = 1) => vi.waitFor(() => expect(enviados.mock.calls.filter(([x]) => x.para === para).length).toBe(n));

/** El enlace del último correo enviado a `para`. */
function enlace(para: string) {
  const c = enviados.mock.calls.map(([x]) => x).findLast((x) => x.para === para);
  expect(c, `sin correo para ${para}`).toBeDefined();
  return c!.texto.match(/https?:\/\/\S+/)![0];
}

const status = (e: unknown) => (e as { statusCode?: number }).statusCode;

describe("verificar el correo", () => {
  it("el registro no abre sesión y envía el enlace; sin verificar no se entra (y se reenvía); el enlace verifica y entra", async () => {
    const email = `${randomUUID()}@test.local`;
    const r = await auth.api.signUpEmail({ body: { email, password: CLAVE_DE_PRUEBA, name: "Ana" } });
    expect(r.token).toBeNull();
    await llegan(email);
    expect(enviados.mock.calls.at(-1)![0]).toMatchObject({ para: email, asunto: "Confirma tu correo" });
    expect(enviados.mock.calls.at(-1)![0].texto).toContain("Hola, Ana:");

    const err = await auth.api.signInEmail({ body: { email, password: CLAVE_DE_PRUEBA } }).catch((e) => e);
    expect(status(err)).toBe(403);
    await llegan(email, 2); // sendOnSignIn

    const res = await auth.handler(new Request(enlace(email)));
    expect(res.headers.getSetCookie().some((c) => c.startsWith("better-auth.session_token="))).toBe(true); // entra solo
    const [u] = await db.select().from(users).where(eq(users.email, email));
    expect(u.emailVerified).toBe(true);
    await expect(auth.api.signInEmail({ body: { email, password: CLAVE_DE_PRUEBA } })).resolves.toMatchObject({ user: { email } });
  });
});

describe("recuperar la contraseña", () => {
  it("un correo sin cuenta responde lo mismo y no envía nada", async () => {
    const r = await auth.api.requestPasswordReset({ body: { email: `${randomUUID()}@test.local`, redirectTo: "/restablecer" } });
    expect(r.status).toBe(true);
    await new Promise((ok) => setTimeout(ok, 50));
    expect(enviados).not.toHaveBeenCalled();
  });

  it("el enlace lleva a /restablecer con el token; cambia la contraseña, cierra las sesiones y no sirve dos veces", async () => {
    const { user, cookie } = await crearSesion("Luis");
    await auth.api.requestPasswordReset({ body: { email: user.email, redirectTo: "/restablecer" } });
    await llegan(user.email, 2); // el de verificación del registro y este
    expect(enviados.mock.calls.at(-1)![0].asunto).toBe("Cambia tu contraseña");

    // El enlace del correo pasa por Better Auth, que comprueba el token y redirige a la pantalla de la app.
    const ida = await auth.handler(new Request(enlace(user.email)));
    const destino = new URL(ida.headers.get("location")!, "http://localhost");
    expect(destino.pathname).toBe("/restablecer");
    const token = destino.searchParams.get("token")!;
    expect(token).toBeTruthy();

    await auth.api.resetPassword({ body: { newPassword: "otra-clave-segura-456", token } });
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull(); // sesiones cerradas
    await expect(auth.api.signInEmail({ body: { email: user.email, password: CLAVE_DE_PRUEBA } })).rejects.toBeDefined();
    await expect(auth.api.signInEmail({ body: { email: user.email, password: "otra-clave-segura-456" } })).resolves.toBeDefined();

    const otra = await auth.api.resetPassword({ body: { newPassword: "una-tercera-789", token } }).catch((e) => e);
    expect(status(otra)).toBe(400);
  });

  it("menos de 8 caracteres no vale", async () => {
    const { user } = await crearSesion();
    await auth.api.requestPasswordReset({ body: { email: user.email, redirectTo: "/restablecer" } });
    await llegan(user.email, 2);
    const token = new URL(enlace(user.email)).pathname.split("/").at(-1)!;
    const err = await auth.api.resetPassword({ body: { newPassword: "corta", token } }).catch((e) => e);
    expect(status(err)).toBe(400);
  });
});

describe("tope de correos", () => {
  it("como mucho 3 cada 10 minutos a la misma dirección, aunque lleguen por rutas distintas", async () => {
    const email = `${randomUUID()}@test.local`;
    await auth.api.signUpEmail({ body: { email, password: CLAVE_DE_PRUEBA, name: "Eva" } }); // 1
    await llegan(email);
    for (let i = 0; i < 3; i++) await auth.api.signInEmail({ body: { email, password: CLAVE_DE_PRUEBA } }).catch(() => {}); // 2, 3, (4)
    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/restablecer" } }); // (5)
    await llegan(email, 3);
    await new Promise((ok) => setTimeout(ok, 100));
    expect(enviados.mock.calls.filter(([x]) => x.para === email)).toHaveLength(3);
  });
});
