// Errores, validación y envoltura de los route handlers de /api/v1 (formato de error de Notion 00.2).
import { sql } from "drizzle-orm";
import { generateKeyBetween } from "fractional-indexing";
import type { ErrorCode } from "./api-types";
import { auth } from "./auth";
import { db } from "./db";

export class ApiErr extends Error {
  constructor(
    public status: number,
    public code: ErrorCode,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** Error que se manda dentro de un stream SSE: solo los ApiErr muestran su código y mensaje; el resto (pg, Node) se registra
 * en el servidor y llega como internal_error, sin detalles de la infraestructura. */
export function sseError(e: unknown): { code: ErrorCode; message: string } {
  if (e instanceof ApiErr) return { code: e.code, message: e.message };
  console.error(e);
  return { code: "internal_error", message: "Error inesperado." };
}

export const notFound = () => new ApiErr(404, "not_found", "No existe o no es tuyo.");
export const invalid = (fields: Record<string, string>) =>
  new ApiErr(400, "validation_error", "Datos inválidos.", { fields });

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Año 1–9999 (Postgres no tiene año 0) y día que existe en ese mes (rechaza el 30 de febrero). */
export function realDate(y: string, mo: string, d: string) {
  const dt = new Date(0);
  dt.setUTCFullYear(+y, +mo - 1, +d); // Date.UTC tomaría los años 0–99 como 1900–1999
  return +y >= 1 && dt.getUTCFullYear() === +y && dt.getUTCMonth() === +mo - 1 && dt.getUTCDate() === +d;
}

/** "YYYY-MM-DD" válido (rechaza 2026-02-30); devuelve los ms UTC de ese día. */
export function day(s: unknown): number | null {
  const m = typeof s === "string" ? DAY.exec(s) : null;
  return m && realDate(m[1], m[2], m[3]) ? Date.parse(`${s}T00:00:00Z`) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITION = /^[0-9A-Za-z]{1,64}$/; // claves de fractional-indexing

/** ¿Clave que fractional-indexing acepta? La UI la usa para calcular posiciones nuevas. */
function isOrderKey(key: string) {
  try {
    generateKeyBetween(key, null);
    return true;
  } catch {
    return false;
  }
}

/** Validador mínimo: acumula los campos inválidos y lanza un solo 400 con details.fields. */
export function check(body: unknown) {
  const isObject = !!body && typeof body === "object" && !Array.isArray(body);
  const b = (isObject ? body : {}) as Record<string, unknown>;
  const fields: Record<string, string> = isObject ? {} : { body: "debe ser un objeto JSON" };
  const has = (k: string) => b[k] !== undefined;
  const uuid = (k: string) => {
    if (typeof b[k] !== "string" || !UUID.test(b[k] as string)) return ((fields[k] = "debe ser un UUID"), b[k] as string);
    return (b[k] as string).toLowerCase(); // Postgres devuelve los uuid en minúsculas: así se comparan y sirven de clave
  };
  const str = (k: string, min: number, max: number) => {
    const s = b[k];
    if (typeof s !== "string" || s.length < min || s.length > max) fields[k] = `texto de ${min} a ${max} caracteres`;
    // Postgres no guarda NUL y reemplaza los surrogates sueltos: rechazarlos evita 500 y reintentos no idempotentes.
    else if (s.includes("\u0000") || !s.isWellFormed()) fields[k] = "texto con caracteres inválidos";
    return s as string;
  };
  const position = (k: string) => {
    if (typeof b[k] !== "string" || !POSITION.test(b[k] as string) || !isOrderKey(b[k] as string)) fields[k] = "posición inválida";
    return b[k] as string;
  };
  const v = {
    uuid,
    uuidOpt: (k: string) => (has(k) ? uuid(k) : undefined),
    /** UUID, null o ausente (undefined). */
    uuidOrNull: (k: string) => (!has(k) ? undefined : b[k] === null ? null : uuid(k)),
    str: (k: string, min = 0, max = 300) => str(k, min, max),
    strOpt: (k: string, min = 0, max = 300) => (has(k) ? str(k, min, max) : undefined),
    /** Texto, null (borrar) o ausente (undefined). */
    strOrNull: (k: string, max = 300) => (!has(k) ? undefined : b[k] === null ? null : str(k, 0, max)),
    /** Color "#rrggbb", null (borrar) o ausente (undefined). */
    hexOrNull(k: string) {
      if (!has(k) || b[k] === null) return b[k] as null | undefined;
      if (typeof b[k] !== "string" || !/^#[0-9a-f]{6}$/i.test(b[k])) fields[k] = "color #rrggbb";
      return b[k] as string;
    },
    position: (k = "position") => position(k),
    positionOpt: (k = "position") => (has(k) ? position(k) : undefined),
    int(k: string, min: number, max: number) {
      const n = b[k];
      if (!Number.isInteger(n) || (n as number) < min || (n as number) > max) fields[k] = `entero de ${min} a ${max}`;
      return n as number;
    },
    /** Día local "YYYY-MM-DD", null o ausente (undefined). */
    dateOrNull(k: string) {
      if (!has(k) || b[k] === null) return b[k] as null | undefined;
      if (day(b[k]) === null) fields[k] = "fecha YYYY-MM-DD real";
      return b[k] as string;
    },
    /** Hora local "HH:MM", null o ausente (undefined). */
    timeOrNull(k: string) {
      if (!has(k) || b[k] === null) return b[k] as null | undefined;
      if (typeof b[k] !== "string" || !TIME.test(b[k] as string)) fields[k] = "hora HH:MM";
      return b[k] as string;
    },
    bool(k: string) {
      if (typeof b[k] !== "boolean") fields[k] = "debe ser true o false";
      return b[k] as boolean;
    },
    arrayOpt(k: string) {
      if (!has(k)) return undefined;
      if (!Array.isArray(b[k])) fields[k] = "debe ser una lista";
      return b[k] as unknown[];
    },
    oneOf<T extends string>(k: string, options: readonly T[]) {
      if (!options.includes(b[k] as T)) fields[k] = `uno de: ${options.join(", ")}`;
      return b[k] as T;
    },
    done() {
      if (Object.keys(fields).length) throw invalid(fields);
    },
  };
  return v;
}

export const isUuid = (s: string) => UUID.test(s);

/** Un ID de la URL que no es UUID no puede existir: 404 en vez de un error de Postgres. */
export function pathId(id: string) {
  if (!UUID.test(id)) throw notFound();
  return id;
}

/** Zona horaria IANA que conoce Postgres (Intl acepta "+05:00" y Postgres le invierte el signo); si no, 400 en `field`. */
export async function assertTimeZone(tz: unknown, field = "tz"): Promise<string> {
  const ok =
    typeof tz === "string" &&
    (await db.execute(sql`select 1 from pg_timezone_names where name = ${tz} and name !~ '^[+-]'`)).rows.length > 0;
  if (!ok) throw invalid({ [field]: "zona horaria IANA, p. ej. America/Bogota" });
  return tz as string;
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw invalid({ body: "JSON inválido" });
  }
}

export const json = (data: unknown, status = 200) => Response.json(data, { status });

/** Contra CSRF en las escrituras: el Origin (si el navegador lo manda) debe ser la propia app, y el cuerpo, JSON.
 * Un formulario de otro sitio solo puede mandar text/plain o form-data sin preflight. */
function sameOrigin(req: Request) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const origin = req.headers.get("origin");
  const allowed = [new URL(req.url).origin, process.env.BETTER_AUTH_URL && new URL(process.env.BETTER_AUTH_URL).origin];
  if (origin && !allowed.includes(origin)) throw new ApiErr(403, "forbidden", "Origen no permitido.");
  const type = req.headers.get("content-type");
  if (type && !type.startsWith("application/json")) throw new ApiErr(403, "forbidden", "El cuerpo debe ser JSON.");
}

/** Corre `fn` con el usuario de la sesión; traduce ApiErr y errores inesperados al formato de 00.2. */
export async function handle(req: Request, fn: (userId: string) => Promise<Response>): Promise<Response> {
  try {
    sameOrigin(req);
    const session = await auth.api.getSession({ headers: req.headers });
    if (!session) throw new ApiErr(401, "unauthenticated", "Inicia sesión.");
    return await fn(session.user.id);
  } catch (e) {
    if (e instanceof ApiErr)
      return json({ error: { code: e.code, message: e.message, ...(e.details && { details: e.details }) } }, e.status);
    console.error(e);
    return json({ error: { code: "internal_error", message: "Error inesperado." } }, 500);
  }
}
