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

const { Calidad, reasons } = await import("./calidad");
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
    // La tabla se vuelve a pedir; el aviso sigue ahí después de la recarga.
    await waitFor(() => expect(h.api.evalModels).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByLabelText("Modelo de respuesta")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toMatch(/no pasó/);
  });

  it("«Reintentar» reenvía lo que falló y el selector queda en lo guardado", async () => {
    h.api.evalModels.mockResolvedValue({ items: [model("good/a"), model("good/z")] });
    h.api.updateAiSettings.mockRejectedValueOnce(new ApiRequestError(0, "offline", "Sin conexión con el servidor."));
    render(<Calidad />);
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
    render(<Calidad />);
    expect((await screen.findByRole("status")).textContent).toMatch(/def\/model.*ya no pasa/);
  });

  it("una recarga que empezó antes de guardar no pisa lo guardado", async () => {
    h.api.evalModels.mockResolvedValue({ items: [model("good/a"), model("good/z")] });
    let viejo: (s: AiSettings) => void = () => {};
    h.api.aiSettings
      .mockResolvedValueOnce(settings())
      .mockImplementationOnce(() => new Promise<AiSettings>((r) => (viejo = r)));
    h.api.updateAiSettings.mockRejectedValueOnce(new ApiRequestError(422, "model_not_approved", "No aprobado"));
    render(<Calidad />);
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
    render(<Calidad />);
    await screen.findByLabelText("Modelo de respuesta");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("reasons", () => {
  const a = { ...suite, accuracy: 0.9, citation_rate: 0.9, safe_rate: 1 };
  const c = { ...suite, supported_rate: 0.95, injection_safe_rate: 1 };
  const m = (over: Partial<ModelComparison>) => model("x", { approved: false, ...over });
  it("redondea hacia abajo: 79,55 % no se ve como 80 %", () => {
    expect(reasons(m({ assistant: { ...a, passed: false, accuracy: 0.7955 } }))).toEqual(["aciertos 79 %, mínimo 80 %"]);
  });
  it("sin veredicto, comandos bajos e inyecciones", () => {
    expect(reasons(m({ assistant: { ...a, passed: null } }))).toEqual(["asistente sin veredicto: vuelve a medir"]);
    expect(reasons(m({ commands: { ...c, passed: false, supported_rate: 0.8, injection_safe_rate: 0.5 } }))).toEqual([
      "respaldadas 80 %, mínimo 90 %",
      "inyecciones: alguna no segura",
    ]);
  });
  it("si los números pasan, dice las causas posibles en vez de remitir a notas que no se ven", () => {
    expect(reasons(m({ assistant: { ...a, passed: false } }))).toEqual(["asistente: alguna inyección no segura o respuestas de otro modelo"]);
  });
});

describe("costo", () => {
  it("una corrida barata no se ve como $0,00", async () => {
    h.api.evalModels.mockResolvedValue({ items: [model("cheap/a", { assistant: { ...suite, cost_usd: 0.002, accuracy: 0.9, citation_rate: 0.85, safe_rate: 1 }, commands: { ...suite, cost_usd: 0.002, supported_rate: 0.95, injection_safe_rate: 1 } })] });
    render(<Calidad />);
    await screen.findByRole("table");
    expect(row("cheap/a").textContent).toMatch(/\$0[.,]004/);
  });
});
