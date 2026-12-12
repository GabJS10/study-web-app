import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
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
  let n: number;
  if (r) {
    const k = `auth:rl:${key}`;
    const [count] = (await r.multi().incr(k).expire(k, rule.window, "NX").exec()) as unknown as [number];
    n = count;
  } else {
    const now = Date.now();
    const e = enMemoria.get(key);
    const actual = e && e.hasta > now ? e : { n: 0, hasta: now + rule.window * 1000 };
    actual.n++;
    enMemoria.set(key, actual);
    n = actual.n;
  }
  return n <= rule.max ? { allowed: true, retryAfter: null } : { allowed: false, retryAfter: rule.window };
}

const ENVIO_DE_CORREO = { window: 600, max: 3 }; // 3 correos cada 10 minutos por IP (docs/plan-auth.md)

// Las tablas de Better Auth no tienen RLS: solo el servidor de auth las toca, como study_app.
export const auth = betterAuth({
  ...authOptions,
  database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification } }),
  emailAndPassword: {
    ...authOptions.emailAndPassword,
    minPasswordLength: 8,
    // Sin confirmar el correo no se entra (las cuentas anteriores quedaron verificadas, migración 0009).
    requireEmailVerification: true,
    revokeSessionsOnPasswordReset: true, // al cambiar la contraseña se cierran todas las sesiones
    sendResetPassword: async ({ user, url }) => {
      const c = correoRecuperar(user.name, url);
      avisarEnConsola(c.asunto, user.email, url);
      await enviarCorreo({ para: user.email, ...c });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true, // entrar sin verificar reenvía el enlace
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      const c = correoVerificacion(user.name, url);
      avisarEnConsola(c.asunto, user.email, url);
      await enviarCorreo({ para: user.email, ...c });
    },
  },
  rateLimit: {
    enabled: true, // también en desarrollo, para poder probarlo
    customStorage: { consume: consumir },
    customRules: { "/request-password-reset": ENVIO_DE_CORREO, "/send-verification-email": ENVIO_DE_CORREO },
  },
});
