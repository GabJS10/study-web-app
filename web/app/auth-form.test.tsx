// @vitest-environment jsdom
// Entrar y crear cuenta con el diseño «Portada» (docs/plan-auth.md, bloque A): los campos de cada modo y el envío.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  push: vi.fn(),
  signIn: vi.fn(async () => ({ error: null })),
  signUp: vi.fn(async () => ({ error: { message: "Ese correo ya tiene cuenta." } })),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push, refresh: vi.fn() }) }));
vi.mock("@/lib/auth-client", () => ({ authClient: { signIn: { email: h.signIn }, signUp: { email: h.signUp } } }));
const { AuthForm } = await import("./auth-form");

afterEach(cleanup);

it("entrar: correo y contraseña, sin nombre; al entrar va a /app", async () => {
  render(<AuthForm mode="login" />);
  expect(screen.getByRole("heading", { level: 1, name: "Entrar" })).toBeTruthy();
  expect(screen.queryByLabelText("Nombre")).toBeNull();
  fireEvent.change(screen.getByLabelText("Correo"), { target: { value: "a@b.co" } });
  fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: "12345678" } });
  fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
  await waitFor(() => expect(h.push).toHaveBeenCalledWith("/app"));
  expect(h.signIn).toHaveBeenCalledWith({ email: "a@b.co", password: "12345678" });
  expect(screen.getByRole("link", { name: "Crea tu cuenta" }).getAttribute("href")).toBe("/signup");
});

it("crear cuenta: pide el nombre y muestra el error del servidor", async () => {
  render(<AuthForm mode="signup" />);
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Ana" } });
  fireEvent.change(screen.getByLabelText("Correo"), { target: { value: "a@b.co" } });
  fireEvent.change(screen.getByLabelText(/Contraseña/), { target: { value: "12345678" } });
  fireEvent.click(screen.getByRole("button", { name: "Crear cuenta" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Ese correo ya tiene cuenta.");
  expect(h.signUp).toHaveBeenCalledWith({ email: "a@b.co", password: "12345678", name: "Ana" });
  expect(screen.getByRole("link", { name: "Entra" }).getAttribute("href")).toBe("/login");
});
