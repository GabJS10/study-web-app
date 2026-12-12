// @vitest-environment jsdom
// Entrar, crear cuenta, recuperar y restablecer la contraseña con el diseño «Portada» (docs/plan-auth.md, bloques A y B).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type R = { error: { status?: number; code?: string; message?: string } | null };
const ok: R = { error: null };
const h = vi.hoisted(() => ({
  push: vi.fn(),
  signIn: vi.fn(),
  signUp: vi.fn(),
  social: vi.fn(),
  reenviar: vi.fn(),
  pedir: vi.fn(),
  restablecer: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push, refresh: vi.fn() }) }));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { email: h.signIn, social: h.social },
    signUp: { email: h.signUp },
    sendVerificationEmail: h.reenviar,
    requestPasswordReset: h.pedir,
    resetPassword: h.restablecer,
  },
}));
const { AuthForm, errorDeGoogle } = await import("./auth-form");
const { Recuperar } = await import("./recuperar/recuperar");
const { Restablecer } = await import("./restablecer/restablecer");

beforeEach(() => Object.values(h).forEach((f) => f.mockReset()));
afterEach(cleanup);

const escribir = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("entrar", () => {
  it("correo y contraseña, sin nombre; al entrar va a /app; enlaza a recuperar la contraseña", async () => {
    h.signIn.mockResolvedValue(ok);
    render(<AuthForm mode="login" />);
    expect(screen.queryByLabelText("Nombre")).toBeNull();
    expect(screen.getByRole("link", { name: "¿Olvidaste tu contraseña?" }).getAttribute("href")).toBe("/recuperar");
    escribir("Correo", "a@b.co");
    escribir("Contraseña", "12345678");
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(h.push).toHaveBeenCalledWith("/app"));
    expect(h.signIn).toHaveBeenCalledWith({ email: "a@b.co", password: "12345678", callbackURL: "/app" });
  });

  it("sin verificar el correo (403) y con el límite (429) muestra su propio aviso", async () => {
    h.signIn.mockResolvedValueOnce({ error: { status: 403, code: "EMAIL_NOT_VERIFIED", message: "Email not verified" } });
    render(<AuthForm mode="login" />);
    escribir("Correo", "a@b.co");
    escribir("Contraseña", "12345678");
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Confirma tu correo/);
    h.signIn.mockResolvedValueOnce({ error: { status: 429, message: "Too many requests" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Demasiados intentos/));
    expect(h.push).not.toHaveBeenCalled();
  });
});

describe("Google", () => {
  it("sin configurar no hay botón; configurado, va a Google y vuelve a /app (o a /login si falla)", () => {
    h.social.mockReturnValue(new Promise(() => {})); // el navegador se va a Google
    render(<AuthForm mode="login" />);
    expect(screen.queryByRole("button", { name: "Continuar con Google" })).toBeNull();
    cleanup();
    render(<AuthForm mode="signup" google />);
    fireEvent.click(screen.getByRole("button", { name: "Continuar con Google" }));
    expect(h.social).toHaveBeenCalledWith({ provider: "google", callbackURL: "/app", errorCallbackURL: "/login" });
  });

  it("al volver con ?error=account_not_linked explica qué hacer", () => {
    render(<AuthForm mode="login" google errorGoogle="account_not_linked" />);
    expect(screen.getByRole("alert").textContent).toMatch(/todavía sin confirmar/);
    expect(errorDeGoogle("access_denied")).toMatch(/No se pudo entrar con Google/);
    expect(errorDeGoogle(undefined)).toBe("");
  });
});

describe("crear cuenta", () => {
  it("pide el nombre; al terminar no entra: «Revisa tu correo», con reenviar", async () => {
    h.signUp.mockResolvedValue(ok);
    h.reenviar.mockResolvedValue(ok);
    render(<AuthForm mode="signup" />);
    escribir("Nombre", "Ana");
    escribir("Correo", "a@b.co");
    escribir(/Contraseña/, "12345678");
    fireEvent.click(screen.getByRole("button", { name: "Crear cuenta" }));
    await screen.findByRole("heading", { name: "Revisa tu correo" });
    expect(h.signUp).toHaveBeenCalledWith({ email: "a@b.co", password: "12345678", name: "Ana", callbackURL: "/app" });
    expect(h.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reenviar el enlace" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/otra vez/);
    expect(h.reenviar).toHaveBeenCalledWith({ email: "a@b.co", callbackURL: "/app" });
  });

  it("muestra el error del servidor", async () => {
    h.signUp.mockResolvedValue({ error: { message: "Ese correo ya tiene cuenta." } });
    render(<AuthForm mode="signup" />);
    escribir("Nombre", "Ana");
    escribir("Correo", "a@b.co");
    escribir(/Contraseña/, "12345678");
    fireEvent.click(screen.getByRole("button", { name: "Crear cuenta" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Ese correo ya tiene cuenta.");
  });
});

describe("recuperar y restablecer la contraseña", () => {
  it("recuperar responde siempre lo mismo y vuelve a /restablecer", async () => {
    h.pedir.mockResolvedValue(ok);
    render(<Recuperar />);
    escribir("Correo", "a@b.co");
    fireEvent.click(screen.getByRole("button", { name: "Enviar el enlace" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/Si el correo tiene cuenta/);
    expect(h.pedir).toHaveBeenCalledWith({ email: "a@b.co", redirectTo: "/restablecer" });
  });

  it("sin conexión avisa y deja reintentar", async () => {
    h.pedir.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(ok);
    render(<Recuperar />);
    escribir("Correo", "a@b.co");
    fireEvent.click(screen.getByRole("button", { name: "Enviar el enlace" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/No hay conexión/);
    fireEvent.click(screen.getByRole("button", { name: "Enviar el enlace" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/Si el correo tiene cuenta/);
  });

  it("restablecer: las dos contraseñas tienen que coincidir; al guardar, lleva a entrar", async () => {
    h.restablecer.mockResolvedValue(ok);
    render(<Restablecer token="tok" />);
    escribir(/Contraseña nueva/, "nueva-clave-1");
    escribir("Repítela", "otra-cosa-22");
    fireEvent.click(screen.getByRole("button", { name: "Guardar la contraseña" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/no coinciden/);
    expect(h.restablecer).not.toHaveBeenCalled();
    escribir("Repítela", "nueva-clave-1");
    fireEvent.click(screen.getByRole("button", { name: "Guardar la contraseña" }));
    await screen.findByRole("heading", { name: "Contraseña cambiada" });
    expect(h.restablecer).toHaveBeenCalledWith({ newPassword: "nueva-clave-1", token: "tok" });
    expect(screen.getByRole("link", { name: "Entrar" }).getAttribute("href")).toBe("/login");
  });

  it("sin token (enlace vencido o usado) ofrece pedir otro", () => {
    render(<Restablecer token={null} />);
    screen.getByRole("heading", { name: "El enlace ya no vale" });
    expect(screen.getByRole("link", { name: "Pedir otro enlace" }).getAttribute("href")).toBe("/recuperar");
  });
});
