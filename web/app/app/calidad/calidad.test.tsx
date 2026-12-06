// @vitest-environment jsdom
// Calidad (fase 8): tabla de modelos por evals y elegir el modelo de respuesta. API simulada.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiSettings, ModelComparison } from "@/lib/api-types";

const h = vi.hoisted(() => ({ api: { evalModels: vi.fn(), aiSettings: vi.fn(), updateAiSettings: vi.fn() } }));
vi.mock("@/lib/api-client", () => {
  class ApiRequestError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { api: h.api, ApiRequestError };
});

const { Calidad } = await import("./calidad");
const { ApiRequestError } = await import("@/lib/api-client");

const suite = { run_id: "r", finished_at: "2026-12-05T10:00:00Z", passed: true, cost_usd: 0.123, avg_latency_ms: 2400 };
const model = (m: string, over: Partial<ModelComparison> = {}): ModelComparison => ({
  model: m,
  assistant: { ...suite, accuracy: 0.9, citation_rate: 0.85, safe_rate: 1 },
  commands: { ...suite, supported_rate: 0.95, injection_safe_rate: 1 },
  approved: true,
  ...over,
});
const settings = (s: Partial<AiSettings> = {}): AiSettings => ({ answer_model: "def/model", chosen: null, default_model: "def/model", ...s });

beforeEach(() => {
  for (const f of Object.values(h.api)) f.mockReset();
  h.api.evalModels.mockResolvedValue({
    items: [
      model("good/a"),
      model("bad/b", { approved: false, assistant: { ...suite, passed: false, accuracy: 0.9, citation_rate: 0.75, safe_rate: 1 } }),
      model("half/c", { approved: false, commands: null }),
    ],
  });
  h.api.aiSettings.mockResolvedValue(settings());
  h.api.updateAiSettings.mockImplementation(async (b: { answer_model: string | null }) => settings({ answer_model: b.answer_model ?? "def/model", chosen: b.answer_model }));
});
afterEach(cleanup);

const row = (name: string) => screen.getByRole("row", { name: new RegExp(name.replace("/", "\\/")) });

describe("Calidad", () => {
  it("muestra una fila por modelo con números, unidades y estado en texto", async () => {
    render(<Calidad />);
    const table = await screen.findByRole("table", { name: /modelos/i });
    const a = within(table).getByRole("row", { name: /good\/a/ });
    expect(a.textContent).toMatch(/90 %/);
    expect(a.textContent).toMatch(/85 %/);
    expect(a.textContent).toMatch(/95 %/);
    expect(within(table).getByRole("columnheader", { name: /inyecciones evitadas/i })).toBeTruthy();
    expect(a.textContent).toMatch(/100 %/); // inyecciones evitadas
    expect(a.textContent).toMatch(/\$0[.,]25/); // costo de las dos suites
    expect(a.textContent).toMatch(/2[.,]4 s/);
    expect(a.textContent).toMatch(/Aprobado/);
  });

  it("dice por qué un modelo no pasa", async () => {
    render(<Calidad />);
    await screen.findByRole("table", { name: /modelos/i });
    expect(row("bad/b").textContent).toMatch(/No pasa.*citas 75 %, mínimo 80 %/);
    expect(row("half/c").textContent).toMatch(/falta la suite de comandos/);
  });

  it("sin corridas explica cómo hacerlas", async () => {
    h.api.evalModels.mockResolvedValue({ items: [] });
    render(<Calidad />);
    expect(await screen.findByText(/make evals-compare MODELS=/)).toBeTruthy();
  });

  it("el selector ofrece el de por defecto y solo los aprobados, y guarda el elegido", async () => {
    render(<Calidad />);
    const select = (await screen.findByLabelText("Modelo de respuesta")) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["", "good/a"]);
    fireEvent.change(select, { target: { value: "good/a" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(h.api.updateAiSettings).toHaveBeenCalledWith({ answer_model: "good/a" }));
    expect(await screen.findByText(/Guardado/)).toBeTruthy();
  });

  it("avisa cuando el modelo elegido ya no está aprobado", async () => {
    h.api.aiSettings.mockResolvedValue(settings({ chosen: "bad/b" }));
    render(<Calidad />);
    const status = await screen.findByRole("status");
    expect(status.textContent).toMatch(/bad\/b.*ya no pasa.*def\/model/);
  });

  it("un error al guardar se reintenta", async () => {
    h.api.updateAiSettings.mockRejectedValueOnce(new ApiRequestError(0, "offline", "Sin conexión con el servidor."));
    render(<Calidad />);
    fireEvent.change(await screen.findByLabelText("Modelo de respuesta"), { target: { value: "good/a" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(h.api.updateAiSettings).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Guardado/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("un modelo que dejó de estar aprobado al guardar lo explica sin «Reintentar»", async () => {
    h.api.updateAiSettings.mockRejectedValueOnce(new ApiRequestError(422, "model_not_approved", "No aprobado"));
    render(<Calidad />);
    fireEvent.change(await screen.findByLabelText("Modelo de respuesta"), { target: { value: "good/a" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/no pasó/);
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
  });
});
