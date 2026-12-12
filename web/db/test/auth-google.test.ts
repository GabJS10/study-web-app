// Entrar con Google (docs/plan-auth.md, bloque C) sin llamar a Google: el intercambio del código se simula y devuelve un
// id_token con el perfil (Better Auth lo decodifica en el callback; la firma solo se comprueba en el flujo de id_token).
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.GOOGLE_CLIENT_ID = "cliente-de-prueba.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "secreto-de-prueba";
});

import { auth } from "../../lib/auth";
import { db } from "../../lib/db";
import { account as accounts, user as users } from "../schema";
import { CLAVE_DE_PRUEBA, crearSesion } from "./sesion";

const fetchReal = globalThis.fetch;
afterEach(() => vi.restoreAllMocks());

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** Hace todo el viaje: pedir la URL de Google, «volver» con un código y el perfil dado. Devuelve el redirect final. */
async function entrarConGoogle(perfil: { sub: string; email: string; name: string; email_verified: boolean }) {
  const ida = await auth.api.signInSocial({
    body: { provider: "google", callbackURL: "/app", errorCallbackURL: "/login" },
    asResponse: true,
  });
  const { url } = await ida.json();
  const aGoogle = new URL(url);
  expect(aGoogle.searchParams.get("prompt")).toBe("select_account");
  const cookie = ida.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const idToken = `${b64({ alg: "none" })}.${b64({ iss: "https://accounts.google.com", aud: process.env.GOOGLE_CLIENT_ID, ...perfil })}.`;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (u.startsWith("https://oauth2.googleapis.com/token"))
      return Response.json({ access_token: "acceso", id_token: idToken, token_type: "Bearer", expires_in: 3600 });
    return fetchReal(input, init);
  });

  const vuelta = new URL(aGoogle.searchParams.get("redirect_uri")!);
  vuelta.search = new URLSearchParams({ code: "codigo", state: aGoogle.searchParams.get("state")! }).toString();
  const res = await auth.handler(new Request(vuelta, { headers: { cookie } }));
  return { location: res.headers.get("location")!, sesion: res.headers.getSetCookie().some((c) => c.startsWith("better-auth.session_token=")) };
}

const cuentasDe = async (userId: string) => (await db.select().from(accounts).where(eq(accounts.userId, userId))).map((a) => a.providerId).sort();

describe("entrar con Google", () => {
  it("una cuenta nueva entra y queda verificada, con el nombre de Google", async () => {
    const email = `${randomUUID()}@gmail.test`;
    const r = await entrarConGoogle({ sub: randomUUID(), email, name: "Ana Google", email_verified: true });
    expect(r).toEqual({ location: "/app", sesion: true });
    const [u] = await db.select().from(users).where(eq(users.email, email));
    expect(u).toMatchObject({ name: "Ana Google", emailVerified: true });
    expect(await cuentasDe(u.id)).toEqual(["google"]);
  });

  it("con una cuenta verificada del mismo correo se une a ella (sin otro usuario) y la contraseña sigue valiendo", async () => {
    const { user } = await crearSesion("Luis");
    const r = await entrarConGoogle({ sub: randomUUID(), email: user.email, name: "Luis G", email_verified: true });
    expect(r).toEqual({ location: "/app", sesion: true });
    expect(await db.select().from(users).where(eq(users.email, user.email))).toHaveLength(1);
    expect(await cuentasDe(user.id)).toEqual(["credential", "google"]);
    await expect(auth.api.signInEmail({ body: { email: user.email, password: CLAVE_DE_PRUEBA } })).resolves.toBeDefined();
  });

  it("con una cuenta sin verificar del mismo correo no se une: vuelve a /login?error=account_not_linked", async () => {
    const email = `${randomUUID()}@gmail.test`;
    const { user } = await auth.api.signUpEmail({ body: { email, password: CLAVE_DE_PRUEBA, name: "Eva" } });
    const r = await entrarConGoogle({ sub: randomUUID(), email, name: "Eva G", email_verified: true });
    expect(r.sesion).toBe(false);
    const destino = new URL(r.location, "http://x");
    expect(destino.pathname).toBe("/login");
    expect(destino.searchParams.get("error")).toBe("account_not_linked");
    expect(await cuentasDe(user.id)).toEqual(["credential"]);
  });

  it("un correo que Google no verificó no entra ni se une a nada: vuelve a /login con error", async () => {
    const { user } = await crearSesion("Iris");
    for (const email of [`${randomUUID()}@gmail.test`, user.email]) {
      const r = await entrarConGoogle({ sub: randomUUID(), email, name: "Sin verificar", email_verified: false });
      expect(r.sesion).toBe(false);
      expect(new URL(r.location, "http://x").pathname).toBe("/login");
    }
    expect(await cuentasDe(user.id)).toEqual(["credential"]);
    expect(await db.select().from(users).where(eq(users.name, "Sin verificar"))).toHaveLength(0);
  });
});
