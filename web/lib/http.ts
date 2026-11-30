// Errores, validación y envoltura de los route handlers de /api/v1 (formato de error de Notion 00.2).
import type { ErrorCode } from "./api-types";
import { auth } from "./auth";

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

export const notFound = () => new ApiErr(404, "not_found", "No existe o no es tuyo.");
export const invalid = (fields: Record<string, string>) =>
  new ApiErr(400, "validation_error", "Datos inválidos.", { fields });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITION = /^[0-9A-Za-z]{1,64}$/; // claves de fractional-indexing

/** Validador mínimo: acumula los campos inválidos y lanza un solo 400 con details.fields. */
export function check(body: unknown) {
  const b = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const fields: Record<string, string> = {};
  const has = (k: string) => b[k] !== undefined;
  const uuid = (k: string) => {
    if (typeof b[k] !== "string" || !UUID.test(b[k] as string)) fields[k] = "debe ser un UUID";
    return b[k] as string;
  };
  const str = (k: string, min: number, max: number) => {
    const s = b[k];
    if (typeof s !== "string" || s.length < min || s.length > max) fields[k] = `texto de ${min} a ${max} caracteres`;
    return s as string;
  };
  const position = (k: string) => {
    if (typeof b[k] !== "string" || !POSITION.test(b[k] as string)) fields[k] = "posición inválida";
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
    position: (k = "position") => position(k),
    positionOpt: (k = "position") => (has(k) ? position(k) : undefined),
    int(k: string, min: number, max: number) {
      const n = b[k];
      if (!Number.isInteger(n) || (n as number) < min || (n as number) > max) fields[k] = `entero de ${min} a ${max}`;
      return n as number;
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

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw invalid({ body: "JSON inválido" });
  }
}

export const json = (data: unknown, status = 200) => Response.json(data, { status });

/** Corre `fn` con el usuario de la sesión; traduce ApiErr y errores inesperados al formato de 00.2. */
export async function handle(req: Request, fn: (userId: string) => Promise<Response>): Promise<Response> {
  try {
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
