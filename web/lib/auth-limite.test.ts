// El contador del límite de solicitudes cuando Redis falla (docs/auth-adversarial.md, F5): cuenta en memoria.
import { expect, it, vi } from "vitest";

vi.mock("@/lib/quota", () => ({
  redis: async () => ({
    multi() {
      const t = { incr: () => t, expire: () => t, exec: async () => Promise.reject(new Error("Redis caído")) };
      return t;
    },
  }),
}));
const { consumir } = await import("./auth");

it("si el comando de Redis falla, cuenta en memoria y sigue limitando", async () => {
  const regla = { window: 60, max: 2 };
  const clave = `prueba:${Math.random()}`;
  const r = [await consumir(clave, regla), await consumir(clave, regla), await consumir(clave, regla)];
  expect(r.map((x) => x.allowed)).toEqual([true, true, false]);
  expect((await consumir(`otra:${Math.random()}`, regla)).allowed).toBe(true); // cada clave cuenta aparte
});
