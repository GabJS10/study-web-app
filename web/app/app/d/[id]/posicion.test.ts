// La posición de lectura: qué se guarda, cuándo, y qué no la pisa.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ESPERA_MS, type Lugar, seguimiento } from "./posicion";

const en = (page: number, offset = 0): Lugar => ({ page, offset });
const guardar = vi.fn<(l: Lugar, urgente: boolean) => Promise<unknown>>();
const volver = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  guardar.mockReset().mockResolvedValue(undefined);
  volver.mockReset();
});
afterEach(() => void vi.useRealTimers());
const espera = () => vi.advanceTimersByTimeAsync(ESPERA_MS);

it("leer guarda solo el último lugar, tras la espera", async () => {
  const s = seguimiento(en(3), guardar, volver);
  s.mueve(en(3, 0.2));
  s.mueve(en(4, 0.1));
  expect(guardar).not.toHaveBeenCalled();
  await espera();
  expect(guardar).toHaveBeenCalledExactlyOnceWith(en(4, 0.1), false);
});

it("un salto no pisa el lugar, ni mirando alrededor; pasar de página desde ahí sí", async () => {
  const s = seguimiento(en(3), guardar, volver);
  s.salta(en(40));
  expect(volver).toHaveBeenLastCalledWith(en(3));
  s.mueve(en(40, 0.5));
  s.mueve(en(39));
  await espera();
  expect(guardar).not.toHaveBeenCalled();
  s.mueve(en(40));
  await espera();
  expect(volver).toHaveBeenLastCalledWith(null);
  expect(guardar).toHaveBeenCalledExactlyOnceWith(en(40), false);
});

it("«Volver» da el lugar de antes del salto, también lo que aún no se había guardado", async () => {
  const s = seguimiento(en(3), guardar, volver);
  s.mueve(en(5, 0.3));
  s.salta(en(40));
  expect(s.vuelve()).toEqual(en(5, 0.3));
  await espera();
  expect(guardar).toHaveBeenCalledExactlyOnceWith(en(5, 0.3), false);
});

it("saltar dentro de la misma página es leer", async () => {
  const s = seguimiento(en(3), guardar, volver);
  s.salta(en(3, 0.6));
  await espera();
  expect(volver).not.toHaveBeenCalled();
  expect(guardar).toHaveBeenCalledOnce();
});

it("al cerrar se envía en el momento, y lo que falla se reintenta con el próximo envío", async () => {
  const s = seguimiento(null, guardar, volver);
  guardar.mockRejectedValueOnce(new Error("sin red"));
  s.mueve(en(1));
  await espera();
  s.enviar(true);
  expect(guardar).toHaveBeenLastCalledWith(en(1), true);
  s.enviar(true);
  expect(guardar).toHaveBeenCalledTimes(2);
});

it("si falla con otro en espera, se guarda el nuevo y el viejo no vuelve", async () => {
  const s = seguimiento(null, guardar, volver);
  let falla!: (e: Error) => void;
  guardar.mockReturnValueOnce(new Promise((_, no) => (falla = no)));
  s.mueve(en(8));
  await espera();
  s.mueve(en(9));
  await espera();
  expect(guardar).toHaveBeenCalledOnce(); // de a uno
  falla(new Error("sin red"));
  await espera();
  s.enviar(true);
  expect(guardar.mock.calls.map(([l]) => l.page)).toEqual([8, 9]);
});

it("al cerrar sale ya el último, aunque haya otro en curso; si la página sigue viva, se repite para que gane", async () => {
  const s = seguimiento(null, guardar, volver);
  let termina!: () => void;
  guardar.mockReturnValueOnce(new Promise<void>((si) => (termina = si)));
  s.mueve(en(8));
  await espera();
  s.mueve(en(40));
  await espera();
  s.enviar(true);
  expect(guardar).toHaveBeenLastCalledWith(en(40), true);
  termina();
  await espera();
  expect(guardar.mock.calls.map(([l]) => l.page)).toEqual([8, 40, 40]);
  await espera();
  expect(guardar).toHaveBeenCalledTimes(3);
});
