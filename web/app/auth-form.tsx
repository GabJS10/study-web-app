"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

// Diseño «Portada» (docs/plan-auth.md): la portada en tinta azul y el formulario al lado. Lo comparten entrar, crear
// cuenta, recuperar y restablecer la contraseña.
export const CAMPO =
  "h-11 border-0 border-b border-muted bg-transparent px-0.5 font-sans text-base tracking-normal text-ink normal-case placeholder:text-muted focus-visible:border-accent focus-visible:outline-none";
export const ETIQUETA = "etiqueta flex flex-col gap-1.5";
export const BOTON = "flex h-11 items-center justify-center rounded-control bg-accent px-3 font-medium text-on-accent no-underline hover:opacity-90 disabled:opacity-50";
export const BOTON_SECUNDARIO = "h-11 rounded-control border border-line px-3 font-medium text-ink hover:bg-soft disabled:opacity-50";
export const ENLACE = "text-accent-ink underline underline-offset-[3px]";
export const ALERTA = "rounded-control bg-err-soft px-3 py-2 text-err";
export const AVISO = "rounded-control bg-accent-soft px-3 py-2 text-accent-ink";

/** Mensaje para el error de Better Auth: el límite de solicitudes y el correo sin verificar tienen el suyo. */
export function mensajeDeError(e: { status?: number; code?: string; message?: string }) {
  if (e.status === 429) return "Demasiados intentos. Prueba otra vez en unos minutos.";
  if (e.code === "EMAIL_NOT_VERIFIED") return "Confirma tu correo antes de entrar: te enviamos el enlace otra vez.";
  return e.message || "No se pudo continuar.";
}

type Resultado = { error: { status?: number; code?: string; message?: string } | null };
/** La llamada a Better Auth sin lanzar: un fallo de red vuelve como error, para avisar y poder reintentar. */
export async function llamar(p: () => Promise<Resultado>): Promise<Resultado> {
  try {
    return await p();
  } catch {
    return { error: { message: "No hay conexión con el servidor. Prueba otra vez." } };
  }
}

export function Portada({ titulo, bajada, children }: { titulo: string; bajada: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-wrap bg-sheet text-ink">
      {/* Lo que es la app, en tinta azul. En móvil va arriba y se acorta. */}
      <section aria-label="Estudio" className="flex flex-[1_1_520px] flex-col justify-between gap-10 bg-cover px-8 py-8 text-cover-ink sm:px-14 sm:py-10">
        <p className="flex items-center gap-2.5">
          <span aria-hidden="true" className="flex size-[26px] items-center justify-center rounded-[5px] bg-cover-ink text-sm font-semibold text-cover">
            E
          </span>
          <span className="font-display text-xl font-medium">Estudio</span>
        </p>
        <div className="flex max-w-[520px] flex-col gap-7">
          <p className="font-display text-3xl leading-[1.12] sm:text-[44px]">
            Estudia con tu material. <em>Pregunta, y te cita la página.</em>
          </p>
          <figure className="flex flex-col gap-3 rounded-block bg-cover-ink/10 px-5 py-4 max-sm:hidden">
            <figcaption className="etiqueta text-cover-muted">Asistente · Solo tus documentos</figcaption>
            <p className="font-read text-base leading-relaxed">La respuesta sale de lo que subiste, y cada idea lleva su cita.</p>
            <span className="cifra self-start rounded-control border border-cover-ink/35 px-2 py-0.5 text-xs">[1] Tus apuntes · pág. N</span>
          </figure>
        </div>
        <p className="etiqueta text-cover-muted max-sm:hidden">PDF · Subrayados · Repaso · Pomodoro</p>
      </section>

      <main className="flex flex-[1_1_420px] items-center justify-center px-8 py-12">
        <div className="flex w-full max-w-[360px] flex-col gap-7">
          <div className="flex flex-col gap-2">
            <h1 className="font-display text-[34px] leading-tight font-medium">{titulo}</h1>
            <p className="text-ink-2">{bajada}</p>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

/** Entrar o crear cuenta con correo y contraseña. Crear cuenta termina en «Revisa tu correo» (verificación). */
export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [porVerificar, setPorVerificar] = useState<string | null>(null); // correo al que se envió el enlace

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email"));
    const password = String(f.get("password"));
    setPending(true);
    setError("");
    // callbackURL: a dónde lleva el enlace de verificación (entra solo, autoSignInAfterVerification).
    const { error } = await llamar(() =>
      mode === "signup"
        ? authClient.signUp.email({ email, password, name: String(f.get("name")), callbackURL: "/app" })
        : authClient.signIn.email({ email, password, callbackURL: "/app" }),
    );
    setPending(false);
    if (error) return setError(mensajeDeError(error));
    if (mode === "signup") return setPorVerificar(email);
    router.push("/app");
    router.refresh();
  }

  if (porVerificar) return <RevisaTuCorreo email={porVerificar} />;

  return (
    <Portada
      titulo={mode === "signup" ? "Crear cuenta" : "Entrar"}
      bajada={mode === "signup" ? "Solo necesitas un correo y una contraseña." : "Con el correo de tu cuenta."}
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {mode === "signup" && (
          <label className={ETIQUETA}>
            Nombre
            <input name="name" required autoComplete="name" className={CAMPO} />
          </label>
        )}
        <label className={ETIQUETA}>
          Correo
          <input name="email" type="email" required autoComplete="email" placeholder="tu@correo.com" className={CAMPO} />
        </label>
        <label className={ETIQUETA}>
          {mode === "signup" ? "Contraseña · mín. 8" : "Contraseña"}
          <input
            name="password"
            type="password"
            required
            minLength={8}
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            className={CAMPO}
          />
        </label>
        {mode === "login" && (
          <Link href="/recuperar" className={`${ENLACE} -mt-1 self-end text-sm`}>
            ¿Olvidaste tu contraseña?
          </Link>
        )}
        {error && (
          <p role="alert" className={ALERTA}>
            {error}
          </p>
        )}
        <button disabled={pending} className={`${BOTON} mt-3`}>
          {mode === "signup" ? "Crear cuenta" : "Entrar"}
        </button>
      </form>
      <p className="text-ink-2">
        {mode === "signup" ? "¿Ya tienes cuenta? " : "¿Primera vez? "}
        <Link href={mode === "signup" ? "/login" : "/signup"} className={ENLACE}>
          {mode === "signup" ? "Entra" : "Crea tu cuenta"}
        </Link>
      </p>
    </Portada>
  );
}

/** Tras crear la cuenta: el enlace va por correo, y se puede pedir otro (con límite, ver lib/auth.ts). */
function RevisaTuCorreo({ email }: { email: string }) {
  const [estado, setEstado] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pending, setPending] = useState(false);
  async function reenviar() {
    setPending(true);
    const { error } = await llamar(() => authClient.sendVerificationEmail({ email, callbackURL: "/app" }));
    setPending(false);
    setEstado(error ? { ok: false, texto: mensajeDeError(error) } : { ok: true, texto: "Te enviamos el enlace otra vez." });
  }
  return (
    <Portada titulo="Revisa tu correo" bajada={`Te enviamos un enlace a ${email} para confirmar tu cuenta. Al abrirlo entras directamente.`}>
      {estado && (
        <p role={estado.ok ? "status" : "alert"} className={estado.ok ? AVISO : ALERTA}>
          {estado.texto}
        </p>
      )}
      <button type="button" onClick={reenviar} disabled={pending} className={BOTON_SECUNDARIO}>
        Reenviar el enlace
      </button>
      <p className="text-ink-2">
        ¿Ya lo confirmaste?{" "}
        <Link href="/login" className={ENLACE}>
          Entra
        </Link>
      </p>
    </Portada>
  );
}
