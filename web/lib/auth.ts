import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { GoogleProfile } from "better-auth/social-providers";
import { account, session, user, verification } from "../db/schema";
import { avisarEnConsola, correoRecuperar, correoVerificacion, enviarCorreo } from "./correo";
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
async function consumir(key: string, rule: { window: number; max: number }) {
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

const ENVIO_DE_CORREO = { window: 600, max: 3 }; // 3 correos cada 10 minutos por IP (docs/plan-auth.md)

/** Envía sin esperar: el tiempo de respuesta y un fallo de SES no delatan si la cuenta existe. Además, como mucho
 *  3 correos cada 10 minutos a cada dirección, vengan de la ruta que vengan (entrar sin verificar también envía). */
// shortcut: una promesa suelta, que termina porque el servidor es un proceso Node que sigue vivo; en serverless
// (Vercel, Lambda) pasar a after()/waitUntil, o el envío se cortaría al responder.
function enviarEnSegundoPlano(para: string, c: ReturnType<typeof correoVerificacion>, url: string) {
  void (async () => {
    if (!(await consumir(`correo:${para.toLowerCase()}`, ENVIO_DE_CORREO)).allowed) return;
    avisarEnConsola(c.asunto, para, url);
    await enviarCorreo({ para, ...c });
  })().catch((e) => console.error("[correo] no se pudo enviar", e));
}

// Las tablas de Better Auth no tienen RLS: solo el servidor de auth las toca, como study_app.
export const auth = betterAuth({
  ...authOptions,
  database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification }, transaction: true }),
  emailAndPassword: {
    ...authOptions.emailAndPassword,
    minPasswordLength: 8,
    // Sin confirmar el correo no se entra (las cuentas anteriores quedaron verificadas, migración 0009).
    requireEmailVerification: true,
    revokeSessionsOnPasswordReset: true, // al cambiar la contraseña se cierran todas las sesiones
    sendResetPassword: async ({ user, url }) => enviarEnSegundoPlano(user.email, correoRecuperar(user.name, url), url),
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true, // entrar sin verificar reenvía el enlace
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => enviarEnSegundoPlano(user.email, correoVerificacion(user.name, url), url),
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
    customRules: { "/request-password-reset": ENVIO_DE_CORREO, "/send-verification-email": ENVIO_DE_CORREO },
  },
  // Sin proxies de confianza, Better Auth solo acepta un X-Forwarded-For de una sola IP; si no, todos comparten un
  // contador. En producción, AUTH_TRUSTED_PROXIES con los rangos del proxy de la plataforma (docs/pendientes.md).
  advanced: { ipAddress: { trustedProxies: process.env.AUTH_TRUSTED_PROXIES?.split(",").map((s) => s.trim()).filter(Boolean) } },
});
