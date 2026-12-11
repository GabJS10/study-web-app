// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/app" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
const { TransicionRuta } = await import("./transicion-ruta");

afterEach(cleanup);

it("se funde al cambiar de sección, no al cargar ni al volver a dibujar la misma", () => {
  const animate = vi.fn();
  Object.assign(HTMLElement.prototype, { animate });
  const { rerender } = render(<TransicionRuta>hoy</TransicionRuta>);
  expect(animate).not.toHaveBeenCalled();
  rerender(<TransicionRuta>hoy otra vez</TransicionRuta>);
  expect(animate).not.toHaveBeenCalled();
  nav.pathname = "/app/buscar";
  rerender(<TransicionRuta>buscar</TransicionRuta>);
  expect(animate).toHaveBeenCalledOnce();
  expect(animate.mock.calls[0][0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
});
