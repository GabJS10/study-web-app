// @vitest-environment jsdom
// Cuadernos: el árbol por Sala, por libro y sueltos. La API va simulada.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ push: vi.fn(), api: { listSubjects: vi.fn(), listAllPages: vi.fn(), listReadings: vi.fn(), createPage: vi.fn(), movePage: vi.fn() } }));
vi.mock("@/lib/api-client", () => ({
  api: h.api,
  LIBRARY_CHANGED: "l",
  PAGES_CHANGED: "p",
  notifyPagesChanged: vi.fn(),
  notifyLibraryChanged: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push }), useSearchParams: () => new URLSearchParams() }));
const { Cuadernos } = await import("./cuadernos");

const pg = (id: string, title: string, x: object = {}) => ({ id, subject_id: null, reading_id: null, parent_page_id: null, title, icon: null, position: "a0", updated_at: "", ...x });
beforeEach(() => {
  h.api.listSubjects.mockResolvedValue({ items: [{ id: "s1", name: "Retórica", color: null, icon: null, position: "a0" }] });
  h.api.listAllPages.mockResolvedValue({ items: [pg("p1", "Capítulos", { subject_id: "s1" }), pg("p2", "Capítulo 1", { subject_id: "s1", parent_page_id: "p1" }), pg("p3", "Personajes", { reading_id: "r1" }), pg("p4", "Ideas")] });
  h.api.listReadings.mockResolvedValue({ items: [{ id: "r1", title: "Rayuela" }, { id: "r2", title: "Sin cuadernos" }] });
  h.api.createPage.mockReset().mockResolvedValue({ id: "nuevo" });
  h.api.movePage.mockReset().mockResolvedValue({});
});
afterEach(cleanup);
const grupo = async (name: string) => within(await screen.findByRole("region", { name }));

it("agrupa por Sala, por libro y sueltos; una página con otras dentro se contrae", async () => {
  render(<Cuadernos />);
  expect((await grupo("Sueltos")).getByText("Ideas")).toBeTruthy();
  expect((await grupo("Rayuela")).getByText("Personajes")).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Sin cuadernos" })).toBeNull();
  const sala = await grupo("Retórica");
  expect(sala.queryByRole("button", { name: "Contraer Capítulo 1" })).toBeNull();
  fireEvent.click(sala.getByRole("button", { name: "Contraer Capítulos" }));
  expect(sala.queryByText("Capítulo 1")).toBeNull();
  fireEvent.click(sala.getByRole("button", { name: "Expandir Capítulos" }));
  expect(sala.getByText("Capítulo 1")).toBeTruthy();
});

it("crea en el grupo elegido y abre la página", async () => {
  render(<Cuadernos />);
  fireEvent.click(await screen.findByRole("button", { name: "Nuevo cuaderno en Rayuela" }));
  await waitFor(() => expect(h.push).toHaveBeenCalledWith("/app/p/nuevo"));
  expect(h.api.createPage.mock.calls[0][0]).toMatchObject({ subject_id: null, reading_id: "r1", parent_page_id: null });
});

it("arrastrar a otro grupo lo cambia de dueño", async () => {
  render(<Cuadernos />);
  fireEvent.drop(await screen.findByRole("heading", { name: "Retórica" }), { dataTransfer: { getData: () => "p3" } });
  await waitFor(() => expect(h.api.movePage).toHaveBeenCalledOnce());
  expect(h.api.movePage.mock.calls[0]).toMatchObject(["p3", { subject_id: "s1", reading_id: null, parent_page_id: null }]);
});
