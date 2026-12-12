// Límite de uso del asistente (06): 10 preguntas por minuto (cubeta de fichas) y 500 por semana, con reinicio el
// lunes a las 00:00 en la zona horaria del estudiante. Contadores en Redis; si Redis cae, se deja pasar con el mismo
// límite contado en memoria de este proceso (06: «falla abierto con un tope de emergencia»).
import { createClient } from "redis";
import type { Quota } from "./api-types";
import { ApiErr, assertTimeZone } from "./http";

export const PER_MINUTE = 10;
export const WEEKLY_LIMIT = 500;
const REFILL_PER_MS = PER_MINUTE / 60_000;
const DAY_MS = 86_400_000;

// ---- La semana del estudiante en su zona horaria ----

function parts(t: number, tz: string) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1; // lunes = 1
  return { y: +p.year, m: +p.month, d: +p.day, wd, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** Diferencia entre la hora local de `tz` y UTC en el instante `t`. */
function offsetMs(t: number, tz: string) {
  const p = parts(t, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
}

/** Instante UTC de las 00:00 locales de ese día en `tz` (corrige una vez por si el cambio de horario cae en medio). */
function localMidnight(y: number, m: number, d: number, tz: string) {
  const guess = Date.UTC(y, m - 1, d);
  const r = guess - offsetMs(guess, tz);
  const again = guess - offsetMs(r, tz);
  return again === r ? r : again;
}

/** Lunes 00:00 y el lunes siguiente 00:00 de la semana que contiene `now`, en `tz`. */
export function weekWindow(now: number, tz: string) {
  const p = parts(now, tz);
  const monday = new Date(Date.UTC(p.y, p.m - 1, p.d) - (p.wd - 1) * DAY_MS);
  const next = new Date(monday.getTime() + 7 * DAY_MS);
  return {
    start: localMidnight(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate(), tz),
    end: localMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), tz),
  };
}

// ---- Contadores ----

// KEYS[1] = cubeta del minuto, KEYS[2] = contador de la semana.
// ARGV: ahora (ms), capacidad, recarga por ms, límite semanal, ttl de la semana (ms), solo mirar (1) o gastar (0).
// Devuelve {permitido 1|0, espera en ms (-1 si es el límite semanal), usadas en la semana}.
const SCRIPT = `
local now, cap, rate = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local tokens = tonumber(redis.call('HGET', KEYS[1], 't') or cap)
local ts = tonumber(redis.call('HGET', KEYS[1], 'ts') or now)
tokens = math.min(cap, tokens + math.max(0, now - ts) * rate)
local used = tonumber(redis.call('GET', KEYS[2]) or '0')
if ARGV[6] == '1' then return {1, 0, used} end
if used >= tonumber(ARGV[4]) then return {0, -1, used} end
if tokens < 1 then return {0, math.ceil((1 - tokens) / rate), used} end
redis.call('HSET', KEYS[1], 't', tostring(tokens - 1), 'ts', tostring(now))
redis.call('PEXPIRE', KEYS[1], 120000)
used = redis.call('INCR', KEYS[2])
redis.call('PEXPIRE', KEYS[2], ARGV[5])
return {1, 0, used}`;

type Counter = (minKey: string, weekKey: string, now: number, weekTtl: number, peek: boolean) => Promise<[number, number, number]>;

// Respaldo en memoria: la misma lógica que el script, para cuando Redis no responde.
const mem = new Map<string, { t: number; ts: number } | number>();
const memoryCounter: Counter = async (minKey, weekKey, now, _ttl, peek) => {
  const b = (mem.get(minKey) as { t: number; ts: number } | undefined) ?? { t: PER_MINUTE, ts: now };
  const tokens = Math.min(PER_MINUTE, b.t + Math.max(0, now - b.ts) * REFILL_PER_MS);
  const used = (mem.get(weekKey) as number | undefined) ?? 0;
  if (peek) return [1, 0, used];
  if (used >= WEEKLY_LIMIT) return [0, -1, used];
  if (tokens < 1) return [0, Math.ceil((1 - tokens) / REFILL_PER_MS), used];
  mem.set(minKey, { t: tokens - 1, ts: now });
  mem.set(weekKey, used + 1);
  return [1, 0, used + 1];
};

const connect = (url: string) => createClient({ url, socket: { connectTimeout: 500, reconnectStrategy: false } });
type Redis = ReturnType<typeof connect>;
const clients = new Map<string, Promise<Redis | null>>();
const downUntil = new Map<string, number>();

/** Cliente de Redis para REDIS_URL, o null si no responde (se vuelve a intentar a los 30 s). */
export async function redis(): Promise<Redis | null> {
  const url = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
  if (Date.now() < (downUntil.get(url) ?? 0)) return null;
  if (!clients.has(url))
    clients.set(
      url,
      (async () => {
        const c = connect(url);
        c.on("error", () => {}); // los fallos se manejan abajo; sin esto, un corte tira el proceso
        await c.connect();
        return c;
      })().catch(() => null),
    );
  const c = await clients.get(url)!;
  if (!c?.isReady) {
    clients.delete(url);
    downUntil.set(url, Date.now() + 30_000);
    return null;
  }
  return c;
}

// La zona de la semana se fija con la primera pregunta: si se tomara la que manda cada pregunta, rotar `tz` abriría
// un contador nuevo por zona y saltaría el límite. shortcut: quien se muda de zona sigue con la primera; agregar un
// cambio de zona explícito (con espera) si alguien lo pide.
const memTz = new Map<string, string>();
const tzKey = (userId: string) => `rl:${userId}:tz`;

async function count(userId: string, tz: string, now: number, peek: boolean) {
  const run = async (zone: string, counter: Counter) => {
    const { start, end } = weekWindow(now, zone);
    const ttl = end - now + DAY_MS;
    const key = `rl:${userId}:${start}`;
    const r = await counter(`rl:${userId}:min`, key, now, ttl, peek);
    return { allowed: r[0] === 1, waitMs: r[1], used: r[2], resetsAt: new Date(end).toISOString(), gasto: { key, enMemoria: counter === memoryCounter } };
  };
  const memory = () => {
    if (!peek && !memTz.has(userId)) memTz.set(userId, tz);
    return run(memTz.get(userId) ?? tz, memoryCounter);
  };
  const c = await redis();
  if (!c) return memory();
  try {
    // Solo una pregunta fija la zona; mirar el cupo (peek) no la elige.
    if (!peek) await c.set(tzKey(userId), tz, { NX: true });
    const zone = (await c.get(tzKey(userId))) ?? tz;
    return await run(zone, (minKey, weekKey, n, ttl, pk) =>
      c.eval(SCRIPT, {
        keys: [minKey, weekKey],
        arguments: [String(n), String(PER_MINUTE), String(REFILL_PER_MS), String(WEEKLY_LIMIT), String(ttl), pk ? "1" : "0"],
      }) as Promise<[number, number, number]>,
    );
  } catch {
    return memory();
  }
}

/** El cupo después de gastar una pregunta, y dónde se anotó: la semana y el contador exactos, para poder devolverla. */
export type Gasto = Quota & { gasto: { key: string; enMemoria: boolean } };

/** Gasta una pregunta o lanza 429 rate_limited con lo que necesita la interfaz para avisar. */
export async function consume(userId: string, tz: unknown, now = Date.now()): Promise<Gasto> {
  const zone = await assertTimeZone(tz);
  const r = await count(userId, zone, now, false);
  if (!r.allowed) {
    const weekly = r.waitMs < 0;
    throw new ApiErr(
      429,
      "rate_limited",
      weekly ? "Llegaste al límite de preguntas de esta semana." : "Demasiadas preguntas seguidas: espera un momento.",
      {
        retry_after_seconds: weekly ? Math.ceil((Date.parse(r.resetsAt) - now) / 1000) : Math.ceil(r.waitMs / 1000),
        weekly_used: r.used,
        weekly_limit: WEEKLY_LIMIT,
        resets_at: r.resetsAt,
      },
    );
  }
  return { weekly_limit: WEEKLY_LIMIT, weekly_used: r.used, resets_at: r.resetsAt, gasto: r.gasto };
}

/** Devuelve la pregunta gastada: la clave del estudiante no sirvió y no hubo respuesta. La ficha del minuto no se
 *  devuelve: frena a quien insiste con una clave mala.
 *  shortcut: si Redis se cae entre el gasto y la devolución, esa pregunta (1 de 500) se pierde; guardar las pendientes si alguien lo nota. */
export async function refund({ gasto: { key, enMemoria } }: Gasto) {
  if (enMemoria) return void mem.set(key, Math.max(0, ((mem.get(key) as number | undefined) ?? 0) - 1));
  const c = await redis();
  const devuelta = await c
    ?.eval("if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then redis.call('DECR', KEYS[1]) end return 1", { keys: [key] })
    .catch(() => null);
  if (!devuelta) console.error("[cupo] Redis no responde: no se devolvió una pregunta");
}

/** Cupo de la semana sin gastar nada (GET /assistant/quota). */
export async function quota(userId: string, tz: unknown, now = Date.now()): Promise<Quota> {
  const zone = await assertTimeZone(tz);
  const r = await count(userId, zone, now, true);
  return { weekly_limit: WEEKLY_LIMIT, weekly_used: r.used, resets_at: r.resetsAt };
}
