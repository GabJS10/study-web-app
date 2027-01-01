// @vitest-environment jsdom
// Marco: en el lector la fila superior es una píldora que se oculta al leer, sin desmontar lo que lleva dentro.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/app/d/a" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("./sidebar", () => ({ Sidebar: () => null }));
const { Marco, OCULTAR_MS, REVISAR_MS, useHueco } = await import("./marco");

const montajes = vi.fn();
function Reloj() {
  const [abierto, setAbierto] = useState(false);
  useEffect(() => montajes(), []);
  return (
    <button aria-expanded={abierto} onClick={() => setAbierto((x) => !x)}>
      Reloj
    </button>
  );
}
function Lector({ id }: { id: string }) {
  const hueco = useHueco(id);
  return hueco && createPortal(<button>Controles de {id}</button>, hueco);
}
const arbol = (contenido: React.ReactNode = null) => <Marco herramientas={<Reloj />}>{contenido}</Marco>;
const pildora = () => screen.getByRole("button", { name: "Reloj" }).parentElement!;
const oculta = () => pildora().classList.contains("opacity-0");
const pasa = (ms: number) => act(() => vi.advanceTimersByTime(ms));
// jsdom no tiene PointerEvent completo: se pone el tipo a mano.
const mover = (pointerType: string) => fireEvent(window, Object.assign(new Event("pointermove"), { pointerType }));

beforeEach(() => {
  vi.useFakeTimers();
  montajes.mockReset();
  nav.pathname = "/app/d/a";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("se oculta a los 2 s y vuelve con el ratón, un toque o Tab; arrastrar con el dedo o las flechas no la muestran", () => {
  render(arbol());
  expect(oculta()).toBe(false);
  pasa(OCULTAR_MS - 1);
  expect(oculta()).toBe(false);
  pasa(1);
  expect(oculta()).toBe(true);
  mover("touch");
  fireEvent.keyDown(window, { key: "ArrowRight" });
  expect(oculta()).toBe(true);
  for (const vuelve of [() => mover("mouse"), () => fireEvent.click(document.body), () => fireEvent.keyDown(window, { key: "Tab" })]) {
    vuelve();
    expect(oculta()).toBe(false);
    pasa(OCULTAR_MS);
    expect(oculta()).toBe(true);
  }
});

it("vuelve si el foco entra en ella sin clic ni Tab", () => {
  render(arbol());
  pasa(OCULTAR_MS);
  expect(oculta()).toBe(true);
  act(() => screen.getByRole("button", { name: "Reloj" }).focus());
  expect(oculta()).toBe(false);
});

it("no se oculta con algo abierto, el foco dentro, texto seleccionado o un error; al terminar, sí", () => {
  render(arbol(<p>Texto del libro</p>));
  const reloj = screen.getByRole("button", { name: "Reloj" });
  const sigue = () => (pasa(OCULTAR_MS * 3), expect(oculta()).toBe(false));
  // Lo que se abrió queda a la vista 2 s más después de cerrarlo.
  const seOculta = () => (pasa(OCULTAR_MS - 1), expect(oculta()).toBe(false), pasa(REVISAR_MS + 1), expect(oculta()).toBe(true));

  fireEvent.click(reloj); // abre
  sigue();
  fireEvent.click(reloj);
  seOculta();

  act(() => reloj.focus());
  fireEvent.keyDown(reloj, { key: "Tab" });
  sigue();
  act(() => reloj.blur());
  seOculta();

  mover("mouse");
  getSelection()!.selectAllChildren(screen.getByText("Texto del libro"));
  sigue();
  getSelection()!.removeAllRanges();
  seOculta();

  mover("mouse");
  const error = screen.getByText("Texto del libro");
  error.setAttribute("role", "alert");
  sigue();
  error.removeAttribute("role");
  seOculta();
});

it("entrar y salir del lector no desmonta las herramientas, y fuera de él no se ocultan", () => {
  const { rerender } = render(arbol());
  pasa(OCULTAR_MS);
  nav.pathname = "/app/libros";
  rerender(arbol());
  pasa(OCULTAR_MS * 2);
  expect(oculta()).toBe(false);
  nav.pathname = "/app/d/a";
  rerender(arbol());
  expect(oculta()).toBe(false); // al volver se ve otra vez
  expect(montajes).toHaveBeenCalledOnce();
});

it("solo el lector a la vista pinta sus controles, aunque el anterior siga montado", () => {
  const dos = arbol(<><Lector id="a" /><Lector id="b" /></>);
  const { rerender } = render(dos);
  expect(screen.getAllByText(/Controles de/).map((e) => e.textContent)).toEqual(["Controles de a"]);
  nav.pathname = "/app/d/b";
  rerender(arbol(<><Lector id="a" /><Lector id="b" /></>));
  expect(screen.getAllByText(/Controles de/).map((e) => e.textContent)).toEqual(["Controles de b"]);
});
