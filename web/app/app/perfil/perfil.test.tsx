// @vitest-environment jsdom
// Perfil de estudio (fase 7): recuerdos que se ven, agregan, editan y borran, y el dominio por tema. API simulada.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Memory } from "@/lib/api-types";

const h = vi.hoisted(() => ({
  confirmar: vi.fn(),
  api: { listMemories: vi.fn(), createMemory: vi.fn(), updateMemory: vi.fn(), deleteMemory: vi.fn(), mastery: vi.fn(), aiKey: vi.fn(), putAiKey: vi.fn(), deleteAiKey: vi.fn() },
}));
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

vi.mock("./modelo", () => ({ Modelo: () => null })); // tiene sus pruebas en modelo.test.tsx
vi.mock("../confirmar", () => ({ confirmar: h.confirmar }));

const { Perfil } = await import("./perfil");
const { ApiRequestError } = await import("@/lib/api-client");

const mem = (id: string, kind: Memory["kind"], text: string): Memory => ({ id, kind, text, created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:00:00Z" });

beforeEach(() => {
  for (const f of Object.values(h.api)) f.mockReset();
  h.api.listMemories.mockResolvedValue({ items: [mem("m1", "preference", "Explícame con ejemplos de la vida diaria"), mem("m2", "goal", "Aprobar Costos I")] });
  h.api.mastery.mockResolvedValue({
    items: [{ source: { type: "page", id: "p1", title: "Punto de equilibrio" }, subject_id: null, correct: 4, attempts: 10, accuracy: 0.4, last_at: "2026-12-05T10:00:00Z" }],
  });
  h.api.createMemory.mockImplementation(async (b: { id: string; kind: Memory["kind"]; text: string }) => mem(b.id, b.kind, b.text));
  h.api.updateMemory.mockImplementation(async (id: string, b: { text: string }) => mem(id, "preference", b.text));
  h.api.deleteMemory.mockResolvedValue(undefined);
  h.api.aiKey.mockResolvedValue({ configured: false, last4: null });
});
afterEach(cleanup);

const group = (name: string) => screen.getByRole("region", { name });

describe("Perfil de estudio", () => {
  it("muestra los recuerdos agrupados por tipo y el dominio por tema", async () => {
    render(<Perfil />);
    expect(await within(await screen.findByRole("region", { name: "Preferencias" })).findByText("Explícame con ejemplos de la vida diaria")).toBeTruthy();
    expect(within(group("Metas")).getByText("Aprobar Costos I")).toBeTruthy();
    const table = await screen.findByRole("table", { name: /Dominio por tema/ });
    expect(within(table).getByText("Punto de equilibrio")).toBeTruthy();
    expect(within(table).getByText("4 de 10 aciertos (40 %)")).toBeTruthy();
  });

  it("agregar: un error se reintenta con el mismo id y luego aparece en su grupo", async () => {
    h.api.createMemory.mockRejectedValueOnce(new ApiRequestError(0, "offline", "Sin conexión con el servidor."));
    render(<Perfil />);
    await screen.findByText("Aprobar Costos I");
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "goal" } });
    fireEvent.change(screen.getByLabelText("Nuevo recuerdo"), { target: { value: "Leer 20 páginas por día" } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    expect(await within(group("Metas")).findByText("Leer 20 páginas por día")).toBeTruthy();
    const [a, b] = h.api.createMemory.mock.calls.map((c) => c[0]);
    expect(b).toEqual(a);
    expect(b).toMatchObject({ kind: "goal", text: "Leer 20 páginas por día" });
    expect((screen.getByLabelText("Nuevo recuerdo") as HTMLTextAreaElement).value).toBe("");
  });

  it("al pasar el límite avisa qué hacer, sin «Reintentar»", async () => {
    h.api.createMemory.mockRejectedValueOnce(new ApiRequestError(422, "limit_reached", "Límite"));
    render(<Perfil />);
    await screen.findByText("Aprobar Costos I");
    fireEvent.change(screen.getByLabelText("Nuevo recuerdo"), { target: { value: "Otra preferencia" } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/2\.000 caracteres/);
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
  });

  it("editar en el sitio y borrar; un error al borrar se reintenta", async () => {
    h.api.deleteMemory.mockRejectedValueOnce(new ApiRequestError(0, "offline", "Sin conexión con el servidor."));
    render(<Perfil />);
    const prefs = await screen.findByRole("region", { name: "Preferencias" });
    await within(prefs).findByText("Explícame con ejemplos de la vida diaria");
    fireEvent.click(within(prefs).getByRole("button", { name: /Editar/ }));
    const box = within(prefs).getByLabelText("Editar recuerdo");
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "Con ejemplos de cocina" } });
    fireEvent.click(within(prefs).getByRole("button", { name: "Guardar" }));
    expect(await within(prefs).findByText("Con ejemplos de cocina")).toBeTruthy();
    expect(h.api.updateMemory).toHaveBeenCalledWith("m1", { text: "Con ejemplos de cocina" });

    fireEvent.click(within(prefs).getByRole("button", { name: /Borrar/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(within(prefs).queryByText("Con ejemplos de cocina")).toBeNull());
    expect(h.api.deleteMemory).toHaveBeenCalledTimes(2);
  });

  it("si se abre otro recuerdo mientras se guarda el primero, el borrador del segundo no se cierra", async () => {
    h.api.listMemories.mockResolvedValue({ items: [mem("m1", "preference", "Uno"), mem("m3", "preference", "Tres")] });
    let resolve!: (m: Memory) => void;
    h.api.updateMemory.mockReturnValueOnce(new Promise<Memory>((r) => (resolve = r)));
    render(<Perfil />);
    const prefs = await screen.findByRole("region", { name: "Preferencias" });
    fireEvent.click(await within(prefs).findByRole("button", { name: "Editar «Uno»" }));
    fireEvent.change(within(prefs).getByLabelText("Editar recuerdo"), { target: { value: "Uno bis" } });
    fireEvent.click(within(prefs).getByRole("button", { name: "Guardar" }));
    fireEvent.click(within(prefs).getByRole("button", { name: "Editar «Tres»" }));
    fireEvent.change(within(prefs).getByLabelText("Editar recuerdo"), { target: { value: "Borrador de tres" } });
    resolve(mem("m1", "preference", "Uno bis"));
    expect(await within(prefs).findByText("Uno bis")).toBeTruthy();
    expect((within(prefs).getByLabelText("Editar recuerdo") as HTMLTextAreaElement).value).toBe("Borrador de tres");
  });

  it("Escape cancela la edición sin guardar", async () => {
    render(<Perfil />);
    const prefs = await screen.findByRole("region", { name: "Preferencias" });
    await within(prefs).findByText("Explícame con ejemplos de la vida diaria");
    fireEvent.click(within(prefs).getByRole("button", { name: /Editar/ }));
    fireEvent.keyDown(within(prefs).getByLabelText("Editar recuerdo"), { key: "Escape" });
    expect(within(prefs).getByText("Explícame con ejemplos de la vida diaria")).toBeTruthy();
    expect(h.api.updateMemory).not.toHaveBeenCalled();
  });

  it("reintentar un borrado que ya se hizo (404) lo quita de la lista", async () => {
    h.api.deleteMemory
      .mockRejectedValueOnce(new ApiRequestError(0, "offline", "Sin conexión con el servidor."))
      .mockRejectedValueOnce(new ApiRequestError(404, "not_found", "No encontrado."));
    render(<Perfil />);
    const metas = await screen.findByRole("region", { name: "Metas" });
    fireEvent.click(await within(metas).findByRole("button", { name: /Borrar/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(within(metas).queryByText("Aprobar Costos I")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("foco: tras borrar va al «Editar» del recuerdo siguiente, o al título del grupo; tras agregar, al cuadro de texto", async () => {
    h.api.listMemories.mockResolvedValue({ items: [mem("m1", "preference", "Uno"), mem("m3", "preference", "Dos"), mem("m2", "goal", "Meta")] });
    render(<Perfil />);
    const prefs = await screen.findByRole("region", { name: "Preferencias" });
    fireEvent.click(await within(prefs).findByRole("button", { name: "Borrar «Uno»" }));
    await waitFor(() => expect(document.activeElement?.id).toBe("editar-m3"));

    const metas = group("Metas");
    fireEvent.click(within(metas).getByRole("button", { name: "Borrar «Meta»" }));
    await waitFor(() => expect(document.activeElement?.id).toBe("grupo-goal"));

    const box = screen.getByLabelText("Nuevo recuerdo");
    fireEvent.change(box, { target: { value: "Nueva" } });
    screen.getByRole("button", { name: "Agregar" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Agregar" }));
    await within(prefs).findByText("Nueva");
    expect(document.activeElement).toBe(box);
  });

  it("«Reintentar» no borra lo que se escribió después del fallo", async () => {
    h.api.createMemory.mockRejectedValueOnce(new ApiRequestError(0, "offline", "Sin conexión con el servidor."));
    render(<Perfil />);
    await screen.findByText("Aprobar Costos I");
    const box = screen.getByLabelText("Nuevo recuerdo") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Primera" } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar" }));
    const retry = await screen.findByRole("button", { name: "Reintentar" });
    fireEvent.change(box, { target: { value: "Segunda" } });
    fireEvent.click(retry);
    expect(await within(group("Preferencias")).findByText("Primera")).toBeTruthy();
    expect(box.value).toBe("Segunda");
  });

  it("«Reintentar» de una edición no cierra el cuadro si se siguió escribiendo", async () => {
    h.api.updateMemory.mockRejectedValueOnce(new ApiRequestError(0, "offline", "Sin conexión con el servidor."));
    render(<Perfil />);
    const prefs = await screen.findByRole("region", { name: "Preferencias" });
    fireEvent.click(await within(prefs).findByRole("button", { name: /Editar/ }));
    const box = within(prefs).getByLabelText("Editar recuerdo") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "A" } });
    fireEvent.click(within(prefs).getByRole("button", { name: "Guardar" }));
    const retry = await screen.findByRole("button", { name: "Reintentar" });
    fireEvent.change(box, { target: { value: "AB" } });
    fireEvent.click(retry);
    await waitFor(() => expect(h.api.updateMemory).toHaveBeenCalledTimes(2));
    expect((within(prefs).getByLabelText("Editar recuerdo") as HTMLTextAreaElement).value).toBe("AB");
  });
});

describe("Apariencia", () => {
  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it("sin elegir es oscuro; Claro y Sistema se recuerdan, y Sistema sigue al del equipo", async () => {
    render(<Perfil />);
    const temas = screen.getByRole("group", { name: "Apariencia" });
    expect((within(temas).getByRole("radio", { name: "Oscuro" }) as HTMLInputElement).checked).toBe(true);

    fireEvent.click(within(temas).getByRole("radio", { name: "Claro" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("estudio:tema:app")).toBe("light");

    fireEvent.click(within(temas).getByRole("radio", { name: "Sistema" }));
    expect(document.documentElement.dataset.theme).toBe("dark"); // jsdom no dice el tema del equipo
    expect(localStorage.getItem("estudio:tema:app")).toBe("sistema");
  });

  it("al abrir Perfil marca el tema guardado", async () => {
    localStorage.setItem("estudio:tema:app", "light");
    render(<Perfil />);
    await waitFor(() => expect((within(screen.getByRole("group", { name: "Apariencia" })).getByRole("radio", { name: "Claro" }) as HTMLInputElement).checked).toBe(true));
  });
});

describe("clave de OpenRouter", () => {
  const seccion = () => within(screen.getByRole("region", { name: "Clave de OpenRouter" }));

  it("sin clave: se pega en un campo de contraseña, se guarda y solo quedan a la vista los 4 últimos caracteres", async () => {
    h.api.putAiKey.mockResolvedValue({ configured: true, last4: "wxyz" });
    render(<Perfil />);
    const campo = (await screen.findByLabelText("Tu clave")) as HTMLInputElement;
    expect(campo.type).toBe("password");
    fireEvent.change(campo, { target: { value: "  sk-or-v1-secreta-wxyz " } });
    fireEvent.click(seccion().getByRole("button", { name: "Guardar clave" }));
    expect(await screen.findByText("sk-or-…wxyz")).toBeTruthy();
    expect(h.api.putAiKey).toHaveBeenCalledExactlyOnceWith("sk-or-v1-secreta-wxyz");
    expect(screen.queryByLabelText("Tu clave")).toBeNull();
    expect(document.body.innerHTML).not.toContain("secreta");
  });

  it("rechazada: dice el motivo y deja lo escrito para corregirlo", async () => {
    h.api.putAiKey.mockRejectedValue(new ApiRequestError(409, "ai_key_rejected", "OpenRouter no reconoce esa clave."));
    render(<Perfil />);
    const campo = (await screen.findByLabelText("Tu clave")) as HTMLInputElement;
    fireEvent.change(campo, { target: { value: "sk-or-v1-mala" } });
    fireEvent.click(seccion().getByRole("button", { name: "Guardar clave" }));
    expect((await seccion().findByRole("alert")).textContent).toBe("OpenRouter no reconoce esa clave.");
    expect(campo.value).toBe("sk-or-v1-mala");
  });

  it("borrar pide confirmación", async () => {
    h.api.aiKey.mockResolvedValue({ configured: true, last4: "wxyz" });
    h.api.deleteAiKey.mockResolvedValue({ configured: false, last4: null });
    h.confirmar.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<Perfil />);
    await screen.findByText("sk-or-…wxyz");
    await act(async () => void fireEvent.click(seccion().getByRole("button", { name: "Borrar" })));
    expect(h.confirmar).toHaveBeenCalledTimes(1);
    expect(h.api.deleteAiKey).not.toHaveBeenCalled();
    fireEvent.click(seccion().getByRole("button", { name: "Borrar" }));
    expect(await screen.findByLabelText("Tu clave")).toBeTruthy();
  });

  it("si no se pudo consultar, «Reintentar» la vuelve a pedir y muestra los controles", async () => {
    h.api.aiKey.mockRejectedValueOnce(new Error("Sin conexión")).mockResolvedValue({ configured: true, last4: "wxyz" });
    render(<Perfil />);
    expect((await seccion().findByRole("alert")).textContent).toBe("Sin conexión");
    fireEvent.click(seccion().getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("sk-or-…wxyz")).toBeTruthy();
    expect(seccion().queryByRole("alert")).toBeNull();
    expect(seccion().getByRole("button", { name: "Cambiar" })).toBeTruthy();
  });

  it("dos pulsaciones en «Reintentar» hacen una sola consulta", async () => {
    h.api.aiKey.mockRejectedValueOnce(new Error("Sin conexión")).mockReturnValue(new Promise(() => {}));
    render(<Perfil />);
    await seccion().findByRole("alert");
    const boton = seccion().getByRole("button", { name: "Reintentar" });
    await waitFor(() => (fireEvent.click(boton), expect(h.api.aiKey).toHaveBeenCalledTimes(2)));
    fireEvent.click(boton);
    expect(h.api.aiKey).toHaveBeenCalledTimes(2);
  });
});
