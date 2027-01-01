// @vitest-environment jsdom
// Fallos aceptados de la revisión adversarial de la fase 1b (revisores R3 y R4) en el componente del pomodoro.
// Cada prueba FALLA hoy a propósito: documenta el bug hasta que se arregle.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType } from "react";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FocusSettings } from "@/lib/api-types";

const h = vi.hoisted(() => {
  class ApiRequestError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message = "error",
    ) {
      super(message);
    }
  }
  return {
    ApiRequestError,
    api: {
      getFocusSettings: vi.fn(),
      putFocusSettings: vi.fn(async (b: unknown) => b),
      listSounds: vi.fn(async () => ({ items: [] })),
      createFocusSession: vi.fn(async () => ({})),
      focusStats: vi.fn(async () => ({ by_day: [], by_subject: [] })),
      listSubjects: vi.fn(async () => ({ items: [] })),
    },
  };
});
vi.mock("@/lib/api-client", () => ({ api: h.api, ApiRequestError: h.ApiRequestError, notifyFocusChanged: () => {} }));
vi.mock("@/lib/audio", () => ({
  SoundEngine: class {
    async apply() {}
    stopAll() {}
    chime() {}
    active() {
      return [];
    }
  },
}));

const { Pomodoro } = await import("./pomodoro");
// Con el arreglo de R4-4 el componente sabrá de qué cuenta es el estado guardado.
const PomodoroDe = Pomodoro as unknown as ComponentType<{ userId?: string }>;

const AJUSTES: FocusSettings = {
  focus_minutes: 25,
  short_break_minutes: 5,
  long_break_minutes: 15,
  cycles_before_long: 4,
  sound_mix: [],
  mute_on_breaks: false,
};
// Claves sin dueño: lo que quedaba de otra cuenta antes de separar por cuenta.
const STATE_KEY = "estudio:pomodoro";
const PENDING_KEY = "estudio:pomodoro:pending";
// Claves de la cuenta u1.
const STATE_U1 = "estudio:u1:pomodoro";
const PENDING_U1 = "estudio:u1:pomodoro:pending";
const sesion = {
  id: "0193f0aa-0000-7000-8000-000000000001",
  phase: "focus",
  started_at: new Date(Date.now() - 30 * 60_000).toISOString(),
  ended_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  completed: true,
  subject_id: null,
  page_id: null,
};
const reloj = () => screen.getAllByRole("timer")[0].textContent ?? "";

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  h.api.getFocusSettings.mockResolvedValue(AJUSTES);
  globalThis.Notification ??= Object.assign(function () {}, { permission: "denied", requestPermission: async () => "denied" }) as never;
});
afterEach(cleanup);

describe("ajustes del usuario", () => {
  it("[R4-10] Iniciar antes de que lleguen los ajustes usa los del usuario (50 min), no los de fábrica", async () => {
    let entregar!: (s: FocusSettings) => void;
    h.api.getFocusSettings.mockReturnValue(new Promise((r) => (entregar = r)));
    render(<PomodoroDe userId="u1" />);
    await userEvent.click(screen.getByRole("button", { name: "Iniciar la sesión de lectura" }));
    entregar({ ...AJUSTES, focus_minutes: 50 });
    await waitFor(() => expect(reloj()).toMatch(/^(50:00|49:5\d)$/), { timeout: 1500 });
  });

  it("[R3-3] al recargar con un enfoque vencido, el descanso usa los minutos del usuario (2), no 5", async () => {
    const ahora = Date.now();
    localStorage.setItem(
      STATE_U1,
      JSON.stringify({ id: sesion.id, phase: "focus", cycle: 1, startedAt: ahora - 26 * 60_000, endsAt: ahora - 60_000, pausedAt: null, subject_id: null, page_id: null }),
    );
    h.api.getFocusSettings.mockResolvedValue({ ...AJUSTES, short_break_minutes: 2 });
    render(<PomodoroDe userId="u1" />);
    await waitFor(() => expect(reloj()).toMatch(/^0?(2:00|1:5\d)$/), { timeout: 1500 });
  });

  it("[R3-9 / R4-11] borrar el campo Lectura y escribir 30 guarda 30, no 130", async () => {
    render(<PomodoroDe userId="u1" />);
    await userEvent.click(screen.getByRole("button", { name: /^Quedan/ }));
    const campo = await screen.findByRole("spinbutton", { name: "Lectura" });
    await userEvent.clear(campo);
    await userEvent.type(campo, "30");
    expect((campo as HTMLInputElement).value).toBe("30");
  });
});

describe("aviso al cambiar de fase", () => {
  for (const delante of [true, false])
    it(delante ? "con la app delante: solo el aviso de la página" : "con la app detrás: también el del navegador", async () => {
      const Notificacion = Object.assign(vi.fn(function () {}), { permission: "granted" });
      vi.stubGlobal("Notification", Notificacion);
      vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); // jsdom no lo tiene
      const foco = vi.spyOn(document, "hasFocus").mockReturnValue(delante);
      const ahora = Date.now();
      localStorage.setItem(
        STATE_U1,
        JSON.stringify({ id: sesion.id, phase: "focus", cycle: 1, startedAt: ahora - 26 * 60_000, endsAt: ahora - 60_000, pausedAt: null, subject_id: null, page_id: null }),
      );
      try {
        render(<><Toaster /><PomodoroDe userId="u1" /></>);
        expect(await screen.findByText(/: toca descansar\.$/)).toBeTruthy();
        expect(Notificacion).toHaveBeenCalledTimes(delante ? 0 : 1);
      } finally {
        foco.mockRestore();
        vi.unstubAllGlobals();
      }
    });
});

describe("sesiones pendientes", () => {
  for (const [status, code] of [
    [401, "unauthenticated"],
    [429, "rate_limited"],
  ] as const)
    it(`[R3-5 / R4-3] un ${status} no borra la sesión pendiente: se conserva para reintentar`, async () => {
      localStorage.setItem(PENDING_U1, JSON.stringify([sesion]));
      h.api.createFocusSession.mockRejectedValue(new h.ApiRequestError(status, code));
      render(<PomodoroDe userId="u1" />);
      await waitFor(() => expect(h.api.createFocusSession).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 50));
      expect(JSON.parse(localStorage.getItem(PENDING_U1) ?? "[]")).toHaveLength(1);
    });

  it("[R4-4] el pomodoro y las sesiones pendientes de otra cuenta no pasan a la cuenta nueva", async () => {
    const ahora = Date.now();
    // Lo que dejó la cuenta anterior en este navegador.
    localStorage.setItem(PENDING_KEY, JSON.stringify([sesion]));
    localStorage.setItem(
      STATE_KEY,
      JSON.stringify({ id: "x", phase: "short_break", cycle: 1, startedAt: ahora, endsAt: ahora + 5 * 60_000, pausedAt: null, subject_id: null, page_id: null }),
    );
    render(<PomodoroDe userId="cuenta-nueva" />);
    await new Promise((r) => setTimeout(r, 100));
    expect(h.api.createFocusSession).not.toHaveBeenCalled();
    expect(reloj()).toBe("25:00");
  });
});
