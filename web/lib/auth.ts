import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthEndpoint, createAuthMiddleware } from "better-auth/api";
import type { GoogleProfile } from "better-auth/social-providers";
import { account, session, user, verification } from "../db/schema";
import { eq } from "drizzle-orm";
import { avisarEnConsola, correoBienvenida, correoRecuperar, enviarCorreo, type Correo } from "./correo";
import { db } from "./db";
import { redis } from "./quota";

// Opciones compartidas con db/gen-auth-sql.mts, que genera migrations/0000_auth.sql a partir de ellas.
export const authOptions = {
  emailAndPassword: { enabled: true },
} satisfies BetterAuthOptions;

// Límite de solicitudes de Better Auth en Redis, para que valga igual con varias copias del servidor. No se usa
// `secondaryStorage`: Better Auth guardaría ahí también las sesiones, y una caída de Redis las cerraría todas.
// Si Redis no responde, cuenta en memoria (por copia), como el cupo del asistente (lib/quota.ts).
const enMemoria = new Map<string, { n: number; hasta: number }>();
export async function consumir(key: string, rule: { window: number; max: number }) {
  const r = await redis();
  let n = 0;
  if (r) {
    const k = `auth:rl:${key}`;
    try {
      const [count] = (await r.multi().incr(k).expire(k, rule.window, "NX").exec()) as unknown as [number];
      n = count;
    } catch {} // si el comando falla, cuenta en memoria como si Redis no estuviera
  }
  if (!n) {
    const now = Date.now();
    for (const [k, v] of enMemoria) if (v.hasta <= now) enMemoria.delete(k); // solo con Redis caído: barrer es barato
    const e = enMemoria.get(key);
    const actual = e && e.hasta > now ? e : { n: 0, hasta: now + rule.window * 1000 };
    actual.n++;
    enMemoria.set(key, actual);
    n = actual.n;
  }
  return n <= rule.max ? { allowed: true, retryAfter: null } : { allowed: false, retryAfter: rule.window };
}

// Entrar con Google (docs/plan-auth.md, bloque C): solo si están las dos variables; sin ellas el botón no aparece.
export const conGoogle = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

const ENVIO_DE_CORREO = { window: 600, max: 3 }; // 3 correos cada 10 minutos por IP y por dirección (docs/plan-auth.md)
const INTENTOS_DE_ENTRAR = { window: 600, max: 5 }; // por cuenta, sea cual sea la IP (docs/auth-adversarial.md, F2)
export const NOMBRE_MAX = 80;

/** Envía sin esperar: el tiempo de respuesta y un fallo de SES no delatan si la cuenta existe. */
// shortcut: una promesa suelta, que termina porque el servidor es un proceso Node que sigue vivo; en serverless
// (Vercel, Lambda) pasar a after()/waitUntil, o el envío se cortaría al responder.
const enCurso = new Set<Promise<void>>();
function enviarEnSegundoPlano(para: string, c: Omit<Correo, "para">, url: string) {
  const envio = (async () => {
    avisarEnConsola(c.asunto, para, url);
    await enviarCorreo({ para, ...c });
  })()
    .catch((e) => console.error("[correo] no se pudo enviar", e))
    .finally(() => enCurso.delete(envio));
  enCurso.add(envio);
}
/** Para las pruebas: espera a los correos que siguen saliendo. */
export const correosEnviados = () => Promise.all(enCurso);

const correoDe = (body: unknown) => {
  const e = (body as { email?: unknown } | undefined)?.email;
  return typeof e === "string" ? e.trim().toLowerCase() : "";
};

/** Cupo por dirección o por cuenta, contado ANTES de saber si la cuenta existe: así el 429 no delata nada y quien lo
 *  recibe sabe que tiene que esperar (antes el correo se descartaba en silencio; docs/auth-adversarial.md, F3). */
async function cupo(clave: string, regla: { window: number; max: number }) {
  if (!(await consumir(clave, regla)).allowed)
    throw new APIError("TOO_MANY_REQUESTS", { message: "Demasiados intentos con este correo. Prueba otra vez en unos minutos." });
}

/** Crear cuenta sin contraseña (docs/auth-adversarial.md, F1): solo nombre y correo, y el correo trae el enlace para
 *  elegir la contraseña. Así nadie fija la contraseña de un buzón que no controla. Si la cuenta ya existe, el mismo
 *  enlace sirve para cambiarla (F10). La respuesta es siempre la misma. */
const registro = createAuthEndpoint("/registro", { method: "POST" }, async (ctx) => {
  const email = correoDe(ctx.body);
  const name = String((ctx.body as { name?: unknown })?.name ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
    throw new APIError("BAD_REQUEST", { message: "Escribe un correo válido." });
  if (!name || name.length > NOMBRE_MAX) throw new APIError("BAD_REQUEST", { message: `Escribe un nombre de hasta ${NOMBRE_MAX} caracteres.` });
  if (!(await ctx.context.internalAdapter.findUserByEmail(email)))
    await ctx.context.internalAdapter.createUser({ email, name, emailVerified: false }, { method: "email-password" });
  await auth.api.requestPasswordReset({ body: { email, redirectTo: "/restablecer" } });
  return ctx.json({ status: true });
});

// Las tablas de Better Auth no tienen RLS: solo el servidor de auth las toca, como study_app.
export const auth = betterAuth({
  ...authOptions,
  database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification }, transaction: true }),
  emailAndPassword: {
    ...authOptions.emailAndPassword,
    minPasswordLength: 8,
    // Sin confirmar el correo no se entra (las cuentas anteriores quedaron verificadas, migración 0009). El correo se
    // confirma al elegir la contraseña con el enlace (/registro y «¿Olvidaste tu contraseña?»).
    requireEmailVerification: true,
    revokeSessionsOnPasswordReset: true, // al cambiar la contraseña se cierran todas las sesiones
    // Sin verificar todavía, el enlace es el de bienvenida («elige tu contraseña»); si no, el de cambiarla.
    sendResetPassword: async ({ user, url }) =>
      enviarEnSegundoPlano(user.email, user.emailVerified ? correoRecuperar(user.name, url) : correoBienvenida(user.name, url), url),
    // El enlace llegó al buzón: eso verifica el correo (F8).
    onPasswordReset: async ({ user: u }) => {
      if (!u.emailVerified) await db.update(user).set({ emailVerified: true }).where(eq(user.id, u.id));
    },
  },
  plugins: [{ id: "registro", endpoints: { registro } }],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // El registro con contraseña queda solo para el servidor (pruebas y scripts): por HTTP, nunca (F1).
      if (ctx.path === "/sign-up/email" && ctx.request) throw new APIError("NOT_FOUND");
      // El correo se verifica solo al elegir la contraseña: un enlace de verificación del flujo anterior no lo hace (F1).
      if (ctx.path === "/verify-email") throw new APIError("NOT_FOUND");
      // Los cupos son para lo que llega por HTTP: /registro llama a requestPasswordReset por dentro y no cobra dos veces.
      const email = ctx.request ? correoDe(ctx.body) : "";
      if (!email) return;
      if (ctx.path === "/sign-in/email") await cupo(`entrar:${email}`, INTENTOS_DE_ENTRAR);
      if (ctx.path === "/request-password-reset" || ctx.path === "/registro") await cupo(`correo:${email}`, ENVIO_DE_CORREO);
    }),
  },
  socialProviders: conGoogle()
    ? {
        google: {
          clientId: process.env.GOOGLE_CLIENT_ID!,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
          prompt: "select_account",
          // Como el de Better Auth (decodifica el id_token que acaba de dar Google por HTTPS), pero sin perfil si Google no
          // verificó el correo: la cuenta nueva entraría sin verificar. Sin perfil vuelve a /login?error=unable_to_get_user_info.
          getUserInfo: async ({ idToken }) => {
            if (!idToken) return null;
            const p = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString()) as GoogleProfile;
            if (p.email_verified !== true) return null;
            return { user: { name: p.name ?? p.email, email: p.email, image: p.picture, emailVerified: true }, data: p };
          },
        },
      }
    : {},
  // Google se une a la cuenta con el mismo correo solo si los dos lo verificaron. Sin trustedProviders, Better Auth exige
  // el email_verified de Google, y requireLocalEmailVerified (por defecto) el de la cuenta: si no, quien registró antes
  // un correo ajeno con su contraseña entraría a la cuenta del dueño real. Vuelve a /login?error=account_not_linked.
  account: { accountLinking: { enabled: true } },
  rateLimit: {
    enabled: true, // también en desarrollo, para poder probarlo
    customStorage: { consume: consumir },
    customRules: { "/request-password-reset": ENVIO_DE_CORREO, "/registro": ENVIO_DE_CORREO },
  },
  // Sin proxies de confianza, Better Auth acepta un X-Forwarded-For de una sola IP aunque lo mande el cliente: el límite
  // por IP se salta cambiándolo (F2). Por eso los cupos por cuenta y por dirección de `hooks.before`, que no dependen de
  // la IP. En producción, AUTH_TRUSTED_PROXIES con los rangos del proxy de la plataforma.
  advanced: { ipAddress: { trustedProxies: process.env.AUTH_TRUSTED_PROXIES?.split(",").map((s) => s.trim()).filter(Boolean) } },
});
