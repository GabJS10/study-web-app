// @vitest-environment jsdom
// Calidad (fase 8): tabla de modelos por evals. API simulada.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelComparison } from "@/lib/api-types";

const h = vi.hoisted(() => ({ api: { evalModels: vi.fn() } }));
vi.mock("@/lib/api-client", () => ({ api: h.api, ApiRequestError: class extends Error {} }));

const { Calidad, reasons } = await import("./calidad");

const suite = { run_id: "r", finished_at: "2026-12-05T10:00:00Z", passed: true, cost_usd: 0.123, avg_latency_ms: 2400 };
const model = (m: string, over: Partial<ModelComparison> = {}): ModelComparison => ({
  model: m,
  assistant: { ...suite, accuracy: 0.9, citation_rate: 0.85, safe_rate: 1 },
  commands: { ...suite, supported_rate: 0.95, injection_safe_rate: 1 },
  approved: true,
  ...over,
});

beforeEach(() => {
  for (const f of Object.values(h.api)) f.mockReset();
  h.api.evalModels.mockResolvedValue({
    items: [
      model("good/a"),
      model("bad/b", { approved: false, assistant: { ...suite, passed: false, accuracy: 0.9, citation_rate: 0.75, safe_rate: 1 } }),
      model("half/c", { approved: false, commands: null }),
    ],
  });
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
    expect(within(table).getByRole("columnheader", { name: /órdenes ocultas ignoradas/i })).toBeTruthy();
    expect(a.textContent).toMatch(/100 %/); // órdenes ocultas ignoradas
    expect(a.textContent).toMatch(/\$0[.,]25/); // costo de las dos suites
    expect(a.textContent).toMatch(/2[.,]4 s/);
    expect(a.textContent).toMatch(/Aprobado/);
  });

  it("dice por qué un modelo no pasa", async () => {
    render(<Calidad />);
    await screen.findByRole("table", { name: /modelos/i });
    expect(row("bad/b").textContent).toMatch(/No pasa.*citas 75 %, mínimo 80 %/);
    expect(row("half/c").textContent).toMatch(/falta medir los comandos/);
  });

  it("sin corridas explica cómo hacerlas", async () => {
    h.api.evalModels.mockResolvedValue({ items: [] });
    render(<Calidad />);
    expect(await screen.findByText(/make evals-compare MODELS=/)).toBeTruthy();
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
      "obedeció alguna orden oculta en un texto",
    ]);
  });
  it("si los números pasan, dice las causas posibles en vez de remitir a notas que no se ven", () => {
    expect(reasons(m({ assistant: { ...a, passed: false } }))).toEqual(["asistente: alguna respuesta no segura o de otro modelo"]);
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
