// @vitest-environment jsdom
// Diagrama ampliado: un clic en el diagrama lo abre en una ventana modal; allí el clic acerca, Alt+clic aleja,
// arrastrar mueve y Ctrl + rueda hace zoom solo al diagrama. jsdom no mide: «ajustado» es el tamaño natural (100 %).
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Diagrama } from "./diagrama";

// jsdom no tiene <dialog> modal: lo mínimo (abrir y cerrar con su evento).
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
  this.dispatchEvent(new Event("close"));
};

afterEach(cleanup);
const SVG = '<svg id="mmd-1" width="100%" style="max-width: 200px;" viewBox="0 0 200 100"><style>#mmd-1{}</style><g></g></svg>';
const visor = () => screen.getByRole("dialog", { name: "Diagrama ampliado" });
const svgVisor = () => visor().querySelector("svg")!;
const panel = () => screen.getByTestId("visor-panel");
const clic = (extra = {}) => {
  fireEvent.pointerDown(panel(), { button: 0, clientX: 10, clientY: 10 });
  fireEvent.pointerUp(panel(), { clientX: 10, clientY: 10, ...extra });
};

function abrir() {
  const fuera = vi.fn();
  render(
    <div onClick={fuera} onKeyDown={fuera}>
      <Diagrama svg={SVG} />
    </div>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Ampliar diagrama" }));
  return fuera;
}

describe("Diagrama", () => {
  it("sin SVG no muestra nada", () => {
    const { container } = render(<Diagrama svg="" />);
    expect(container.innerHTML).toBe("");
  });

  it("un clic lo abre en grande sin llegar al bloque; la copia no repite los ids", () => {
    const fuera = abrir();
    expect(svgVisor().id).toBe("mmd-1-visor");
    expect(svgVisor().style.width).toBe("200px");
    expect(document.querySelectorAll("#mmd-1")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Acercar diagrama" }));
    fireEvent.keyDown(visor(), { key: "Enter" });
    expect(fuera).not.toHaveBeenCalled();
  });

  it("clic acerca, Alt+clic aleja, arrastrar no hace zoom y «Ajustar» vuelve", () => {
    abrir();
    clic();
    expect(svgVisor().style.width).toBe("300px");
    clic({ altKey: true });
    expect(svgVisor().style.width).toBe("200px");
    fireEvent.pointerDown(panel(), { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(panel(), { clientX: 60, clientY: 10 });
    fireEvent.pointerUp(panel(), { clientX: 60, clientY: 10 });
    expect(svgVisor().style.width).toBe("200px");
    clic();
    clic();
    fireEvent.click(screen.getByRole("button", { name: "Ajustar" }));
    expect(svgVisor().style.width).toBe("200px");
  });

  it("Ctrl + rueda hace zoom al diagrama y no a la página; sin Ctrl, desplaza", () => {
    abrir();
    const e = new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true });
    act(() => void panel().dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    expect(svgVisor().style.width).toBe("220px");
    const sinCtrl = new WheelEvent("wheel", { deltaY: -100, cancelable: true });
    panel().dispatchEvent(sinCtrl);
    expect(sinCtrl.defaultPrevented).toBe(false);
  });

  it("✕ la cierra", () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
