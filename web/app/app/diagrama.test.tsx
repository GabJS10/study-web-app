// @vitest-environment jsdom
// Zoom propio de los diagramas: los botones agrandan el SVG por encima de su ancho natural y «Ajustado» lo devuelve.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Diagrama } from "./diagrama";

afterEach(cleanup);
const SVG = '<svg id="d" width="100%" style="max-width: 200px;" viewBox="0 0 200 100"><g></g></svg>';
const svg = () => document.querySelector("svg")!;

describe("Diagrama", () => {
  it("acerca, aleja y vuelve a ajustarse; los clics no llegan al bloque", () => {
    const fuera = vi.fn();
    render(
      <div onClick={fuera}>
        <Diagrama svg={SVG} />
      </div>,
    );
    expect(svg().getAttribute("style")).toBe("max-width: 200px;");
    fireEvent.click(screen.getByRole("button", { name: "Acercar diagrama" })); // jsdom no mide: parte del ancho natural
    expect(svg().style.width).toBe("250px");
    fireEvent.click(screen.getByRole("button", { name: "Acercar diagrama" }));
    expect(screen.getByRole("button", { name: "Ajustar diagrama al ancho" }).textContent).toBe("156 %");
    fireEvent.click(screen.getByRole("button", { name: "Alejar diagrama" }));
    expect(svg().style.width).toBe("250px");
    fireEvent.click(screen.getByRole("button", { name: "Ajustar diagrama al ancho" }));
    expect(svg().getAttribute("style")).toBe("max-width: 200px;");
    expect(fuera).not.toHaveBeenCalled();
  });

  it("Ctrl + rueda hace zoom al diagrama y no a la página", () => {
    render(<Diagrama svg={SVG} />);
    const caja = svg().parentElement!;
    const e = new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true });
    act(() => void caja.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    expect(svg().style.width).toBe("220px");
    const sinCtrl = new WheelEvent("wheel", { deltaY: -100, cancelable: true });
    caja.dispatchEvent(sinCtrl);
    expect(sinCtrl.defaultPrevented).toBe(false);
  });

  it("la rueda funciona aunque el SVG llegue después de montar", () => {
    const { rerender } = render(<Diagrama svg="" />);
    rerender(<Diagrama svg={SVG} />);
    const e = new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true });
    act(() => void svg().parentElement!.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    expect(svg().style.width).toBe("220px");
  });

  it("Escape sube desde los controles; Enter no", () => {
    const teclas = vi.fn();
    render(
      <div onKeyDown={(e) => teclas(e.key)}>
        <Diagrama svg={SVG} />
      </div>,
    );
    const boton = screen.getByRole("button", { name: "Acercar diagrama" });
    fireEvent.keyDown(boton, { key: "Enter" });
    fireEvent.keyDown(boton, { key: "Escape" });
    expect(teclas.mock.calls).toEqual([["Escape"]]);
  });
});
