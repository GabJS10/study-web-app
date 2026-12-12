// Usuario con la sesión abierta, para las pruebas que llaman a los route handlers con cookie. Con la verificación del
// correo obligatoria (docs/plan-auth.md, bloque B) el registro ya no abre sesión: se marca verificado y se entra.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { guardar } from "../../lib/ai-key";
import { auth } from "../../lib/auth";
import { db } from "../../lib/db";
import { user as users } from "../schema";

export const CLAVE_DE_PRUEBA = "contraseña-de-prueba-123";

export async function crearSesion(name = "Prueba") {
  const email = `${randomUUID()}@test.local`;
  const { user } = await auth.api.signUpEmail({ body: { email, password: CLAVE_DE_PRUEBA, name } });
  await db.update(users).set({ emailVerified: true }).where(eq(users.id, user.id));
  const res = await auth.api.signInEmail({ body: { email, password: CLAVE_DE_PRUEBA }, asResponse: true });
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return { user, cookie };
}

export const CLAVE_IA = "sk-or-v1-clave-de-prueba-0000abcd";
/** Las cuentas que usan la IA necesitan su propia clave de OpenRouter (la red va simulada). Devuelve el mismo id. */
export async function conClave(userId: string) {
  await guardar(userId, CLAVE_IA);
  return userId;
}
