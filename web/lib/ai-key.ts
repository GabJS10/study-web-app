// Clave de OpenRouter de cada estudiante (docs/plan-mejoras-2.md, bloque C): se guarda cifrada y nunca vuelve al
// navegador; solo se ven sus 4 últimos caracteres. El worker la descifra con worker/src/worker/clave.py: mismo formato.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { aiKeys } from "../db/schema";
import type { AiKey } from "./api-types";
import { consumir } from "./auth";
import { withUser } from "./db";
import { ApiErr, check, invalid } from "./http";

const COMPROBAR = { window: 600, max: 10 };
const FORMATO = /^sk-or-[\w-]{10,200}$/; // también impide que un salto de línea llegue a una cabecera

function secreto() {
  const s = process.env.AI_KEYS_SECRET ?? "";
  if (!/^[0-9a-f]{64}$/i.test(s)) throw new ApiErr(503, "ai_unavailable", "Al servidor le falta AI_KEYS_SECRET: no se pueden usar claves de OpenRouter.");
  return Buffer.from(s, "hex");
}

/** nonce (12) + texto cifrado + etiqueta (16). El user_id va autenticado: copiada a otra fila, no se puede descifrar. */
export function cifrar(userId: string, clave: string) {
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secreto(), nonce).setAAD(Buffer.from(userId));
  return Buffer.concat([nonce, c.update(clave, "utf8"), c.final(), c.getAuthTag()]);
}

export function descifrar(userId: string, datos: Buffer) {
  const d = createDecipheriv("aes-256-gcm", secreto(), datos.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(userId));
  d.setAuthTag(datos.subarray(-16));
  return Buffer.concat([d.update(datos.subarray(12, -16)), d.final()]).toString("utf8");
}

const rechazada = (message: string) => new ApiErr(409, "ai_key_rejected", message);
const INVALIDA = "OpenRouter no acepta tu clave. Cámbiala en tu Perfil de estudio.";

/** El error de OpenRouter es de la clave (inválida, sin saldo o en su límite de gasto), no del servicio: qué decirle al
 *  estudiante. null si es otra cosa. El 403 también lo usa la moderación: solo cuenta si habla del límite. */
export function errorDeClave(status: number, detalle = "") {
  if (status === 401) return rechazada(INVALIDA);
  if (status === 402 || (status === 403 && /limit/i.test(detalle)))
    return rechazada("Tu clave de OpenRouter no tiene saldo o llegó a su límite de gasto. Agrégale saldo en OpenRouter o cámbiala en tu Perfil de estudio.");
  return null;
}

/** La clave del estudiante; 409 si no tiene o ya no se puede leer. Nunca se usa la del servidor en su lugar. */
export async function claveDe(userId: string) {
  const [k] = await withUser(userId, (tx) => tx.select({ encrypted: aiKeys.encrypted }).from(aiKeys));
  if (!k) throw new ApiErr(409, "ai_key_missing", "Para usar la IA, agrega tu clave de OpenRouter en tu Perfil de estudio.");
  secreto(); // sin secreto el problema es del servidor, no de la clave
  try {
    return descifrar(userId, k.encrypted);
  } catch {
    throw rechazada("Tu clave guardada ya no se puede leer. Vuelve a ponerla en tu Perfil de estudio.");
  }
}

export async function ver(userId: string): Promise<AiKey> {
  const [k] = await withUser(userId, (tx) => tx.select({ last4: aiKeys.last4 }).from(aiKeys));
  return { configured: !!k, last4: k?.last4 ?? null };
}

/** Guarda sin comprobar (las evals, con la clave del .env). El candado es el mismo del worker al marcar un PDF «sin
 *  clave»: o el worker ya ve esta clave, o quien guarda ya ve ese PDF para mandarlo otra vez a la cola. */
export async function guardar(userId: string, clave: string) {
  const datos = { encrypted: cifrar(userId, clave), last4: clave.slice(-4) };
  await withUser(userId, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ai-key:${userId}`}))`);
    await tx.insert(aiKeys).values({ userId, ...datos }).onConflictDoUpdate({ target: aiKeys.userId, set: datos });
  });
}

/** Comprueba la clave con OpenRouter (no gasta) y la guarda. */
export async function poner(userId: string, body: unknown): Promise<AiKey> {
  const v = check(body);
  const clave = v.str("key", 1, 300);
  v.done();
  if (!FORMATO.test(clave)) throw invalid({ key: "una clave de OpenRouter (empieza con sk-or-)" });
  secreto();
  const { allowed, retryAfter } = await consumir(`clave-ia:${userId}`, COMPROBAR);
  if (!allowed) throw new ApiErr(429, "rate_limited", "Demasiados intentos. Prueba otra vez en unos minutos.", { retry_after_seconds: retryAfter });
  const res = await fetch("https://openrouter.ai/api/v1/key", {
    headers: { Authorization: `Bearer ${clave}` },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (res?.status === 401) throw rechazada("OpenRouter no reconoce esa clave. Revisa que la copiaste completa.");
  if (!res?.ok) throw new ApiErr(503, "ai_unavailable", "No se pudo comprobar la clave con OpenRouter. Inténtalo otra vez.");
  await guardar(userId, clave);
  return ver(userId);
}

export async function borrar(userId: string): Promise<AiKey> {
  await withUser(userId, (tx) => tx.delete(aiKeys));
  return ver(userId);
}
