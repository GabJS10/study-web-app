// @vitest-environment jsdom
// Modelo de respuesta (fase 8), en Perfil: elegir entre los modelos aprobados. API simulada.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

const { Modelo } = await import("./modelo");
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


describe("Modelo de respuesta", () => {
  it("el selector ofrece el de por defecto y solo los aprobados, y guarda el elegido", async () => {
    render(<Modelo />);
    const select = (await screen.findByLabelText("Modelo de respuesta")) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["", "good/a"]);
    fireEvent.change(select, { target: { value: "good/a" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(h.api.updateAiSettings).toHaveBeenCalledWith({ answer_model: "good/a" }));
    expect(await screen.findByText(/Guardado/)).toBeTruthy();
  });

  it("avisa cuando el modelo elegido ya no está aprobado", async () => {
    h.api.aiSettings.mockResolvedValue(settings({ chosen: "bad/b" }));
    render(<Modelo />);
    const status = await screen.findByRole("status");
    expect(status.textContent).toMatch(/bad\/b.*ya no pasa.*def\/model/);
  });

  it("un error al guardar se reintenta", async () => {
    h.api.updateAiSettings.mockRejectedValueOnce(new ApiRequestError(0, "offline", "Sin conexión con el servidor."));
    render(<Modelo />);
    fireEvent.change(await screen.findByLabelText("Modelo de respuesta"), { target: { value: "good/a" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(h.api.updateAiSettings).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Guardado/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("un modelo que dejó de estar aprobado al guardar lo explica sin «Reintentar»", async () => {
    h.api.updateAiSettings.mockRejectedValueOnce(new ApiRequestError(422, "model_not_approved", "No aprobado"));
    render(<Modelo />);
    fireEvent.change(await screen.findByLabelText("Modelo de respuesta"), { target: { value: "good/a" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/no pasó/);
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
    // La tabla se vuelve a pedir; el aviso sigue ahí después de la recarga.
    await waitFor(() => expect(h.api.evalModels).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByLabelText("Modelo de respuesta")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toMatch(/no pasó/);
  });

  it("«Reintentar» reenvía lo que falló y el selector queda en lo guardado", async () => {
    h.api.evalModels.mockResolvedValue({ items: [model("good/a"), model("good/z")] });
    h.api.updateAiSettings.mockRejectedValueOnce(new ApiRequestError(0, "offline", "Sin conexión con el servidor."));
    render(<Modelo />);
    const select = (await screen.findByLabelText("Modelo de respuesta")) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "good/a" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    const retry = await screen.findByRole("button", { name: "Reintentar" });
    fireEvent.change(select, { target: { value: "good/z" } });
    fireEvent.click(retry);
    await waitFor(() => expect(h.api.updateAiSettings).toHaveBeenLastCalledWith({ answer_model: "good/a" }));
    await screen.findByText(/Guardado/);
    expect(select.value).toBe("good/a");
  });

  it("avisa aunque el elegido sea el de por defecto, si dejó de pasar", async () => {
    h.api.aiSettings.mockResolvedValue(settings({ chosen: "def/model", answer_model: "def/model" }));
    render(<Modelo />);
    expect((await screen.findByRole("status")).textContent).toMatch(/def\/model.*ya no pasa/);
  });

  it("una recarga que empezó antes de guardar no pisa lo guardado", async () => {
    h.api.evalModels.mockResolvedValue({ items: [model("good/a"), model("good/z")] });
    let viejo: (s: AiSettings) => void = () => {};
    h.api.aiSettings
      .mockResolvedValueOnce(settings())
      .mockImplementationOnce(() => new Promise<AiSettings>((r) => (viejo = r)));
    h.api.updateAiSettings.mockRejectedValueOnce(new ApiRequestError(422, "model_not_approved", "No aprobado"));
    render(<Modelo />);
    const select = (await screen.findByLabelText("Modelo de respuesta")) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "good/a" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(h.api.aiSettings).toHaveBeenCalledTimes(2)); // la recarga quedó pendiente
    fireEvent.change(select, { target: { value: "good/z" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await screen.findByText(/Guardado.*good\/z/);
    viejo(settings({ chosen: "good/a", answer_model: "good/a" })); // la lectura vieja llega tarde
    await new Promise((r) => setTimeout(r, 0));
    expect(select.value).toBe("good/z");
  });

  it("sin «ya no pasa» cuando el elegido sigue aprobado", async () => {
    h.api.aiSettings.mockResolvedValue(settings({ chosen: "good/a", answer_model: "good/a" }));
    render(<Modelo />);
    await screen.findByLabelText("Modelo de respuesta");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("lleva a la comparación de modelos", async () => {
    render(<Modelo />);
    expect((await screen.findByRole("link", { name: "Comparar modelos" })).getAttribute("href")).toBe("/app/calidad");
  });
});
