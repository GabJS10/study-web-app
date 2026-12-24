// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Confirmacion, confirmar } from "./confirmar";

// jsdom no tiene <dialog> modal: lo mínimo (abrir y cerrar con su evento).
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
  this.dispatchEvent(new Event("close"));
};
afterEach(cleanup);

const preguntar = (mensaje = "¿Borrar?") => {
  let r!: Promise<boolean>;
  act(() => void (r = confirmar(mensaje, "Borrar")));
  return r;
};

it("solo el botón de la acción da true; Cancelar y Esc dan false y la ventana se cierra", async () => {
  render(<Confirmacion />);
  let r = preguntar();
  expect(screen.getByRole("alertdialog", { name: "¿Borrar?" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Borrar" }));
  expect(await r).toBe(true);
  expect(screen.queryByRole("alertdialog")).toBeNull();

  r = preguntar();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(await r).toBe(false);

  r = preguntar();
  act(() => screen.getByRole<HTMLDialogElement>("alertdialog").close()); // Esc: el navegador la cierra
  expect(await r).toBe(false);
});

it("dos preguntas seguidas: cada una recibe su respuesta", async () => {
  render(<Confirmacion />);
  const [a, b] = [preguntar("¿A?"), preguntar("¿B?")];
  fireEvent.click(screen.getByRole("button", { name: "Borrar" }));
  expect(await a).toBe(true);
  expect(screen.getByRole("alertdialog", { name: "¿B?" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(await b).toBe(false);
});
