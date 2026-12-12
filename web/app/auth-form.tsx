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
  if (e.code === "EMAIL_NOT_VERIFIED") return "Esta cuenta todavía no confirmó su correo. Elige tu contraseña con «¿Olvidaste tu contraseña?».";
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

/** Crear cuenta (endpoint /registro de lib/auth.ts): siempre responde lo mismo, exista o no la cuenta. */
const pedirCuenta = (email: string, name: string) => authClient.$fetch("/registro", { method: "POST", body: { email, name } });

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

/** El aviso para el `?error=` con que se vuelve a /login: de Google (en minúsculas) o de un enlace del correo vencido
 *  o ya usado (en mayúsculas, como INVALID_TOKEN; docs/auth-adversarial.md, F6). */
export function errorDeEntrada(codigo: string | undefined) {
  if (!codigo) return "";
  if (codigo === "account_not_linked")
    return "Ya pediste una cuenta con ese correo y todavía no elegiste tu contraseña. Abre el enlace que te enviamos, o pide otro en «¿Olvidaste tu contraseña?».";
  if (codigo === codigo.toUpperCase()) return "El enlace venció o ya se usó. Pide otro en «¿Olvidaste tu contraseña?».";
  return "No se pudo entrar con Google. Prueba otra vez.";
}

/** Entrar con correo y contraseña, o crear cuenta con nombre y correo (la contraseña se elige con el enlace del correo:
 *  docs/auth-adversarial.md, F1). Con Google si está configurado; Google ya trae el correo verificado. */
export function AuthForm({ mode, google = false, errorInicial }: { mode: "login" | "signup"; google?: boolean; errorInicial?: string }) {
  const router = useRouter();
  const [error, setError] = useState(() => errorDeEntrada(errorInicial));
  const [pending, setPending] = useState(false);
  const [porVerificar, setPorVerificar] = useState<{ email: string; nombre: string } | null>(null); // a quién se envió el enlace

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email"));
    setPending(true);
    setError("");
    const { error } = await llamar(() =>
      mode === "signup" ? pedirCuenta(email, String(f.get("name"))) : authClient.signIn.email({ email, password: String(f.get("password")) }),
    );
    setPending(false);
    if (error) return setError(mensajeDeError(error));
    if (mode === "signup") return setPorVerificar({ email, nombre: String(f.get("name")) });
    router.push("/app");
    router.refresh();
  }

  if (porVerificar) return <RevisaTuCorreo {...porVerificar} />;

  return (
    <Portada
      titulo={mode === "signup" ? "Crear cuenta" : "Entrar"}
      bajada={mode === "signup" ? "Tu nombre y tu correo. La contraseña la eliges con el enlace que te enviamos." : "Con el correo de tu cuenta."}
    >
      {google && (
        <>
          <BotonGoogle onError={setError} />
          <p className="etiqueta flex items-center gap-3 text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">o con tu correo</p>
        </>
      )}
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {mode === "signup" && (
          <label className={ETIQUETA}>
            Nombre
            <input name="name" required maxLength={80} autoComplete="name" className={CAMPO} />
          </label>
        )}
        <label className={ETIQUETA}>
          Correo
          <input name="email" type="email" required autoComplete="email" placeholder="tu@correo.com" className={CAMPO} />
        </label>
        {mode === "login" && (
          <>
            <label className={ETIQUETA}>
              Contraseña
              <input name="password" type="password" required autoComplete="current-password" className={CAMPO} />
            </label>
            <Link href="/recuperar" className={`${ENLACE} -mt-1 self-end text-sm`}>
              ¿Olvidaste tu contraseña?
            </Link>
          </>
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

/** «Continuar con Google» con el logo y los colores de las normas de marca de Google (--google en globals.css). */
function BotonGoogle({ onError }: { onError: (m: string) => void }) {
  const [pending, setPending] = useState(false);
  async function entrar() {
    setPending(true);
    // Si sale bien, el navegador se va a Google; al volver, a /app, o a /login?error=… si algo falló.
    const { error } = await llamar(() => authClient.signIn.social({ provider: "google", callbackURL: "/app", errorCallbackURL: "/login" }));
    if (error) {
      setPending(false);
      onError(mensajeDeError(error));
    }
  }
  return (
    <button
      type="button"
      onClick={entrar}
      disabled={pending}
      className="flex h-11 items-center justify-center gap-3 rounded-control border border-google-line bg-google px-3 font-medium text-google-ink hover:opacity-90 disabled:opacity-50"
    >
      <svg aria-hidden="true" viewBox="0 0 48 48" className="size-[18px]">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
      </svg>
      Continuar con Google
    </button>
  );
}

/** Tras crear la cuenta: el enlace va por correo, y se puede pedir otro (con límite, ver lib/auth.ts). */
function RevisaTuCorreo({ email, nombre }: { email: string; nombre: string }) {
  const [estado, setEstado] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pending, setPending] = useState(false);
  async function reenviar() {
    setPending(true);
    const { error } = await llamar(() => pedirCuenta(email, nombre));
    setPending(false);
    setEstado(error ? { ok: false, texto: mensajeDeError(error) } : { ok: true, texto: "Te enviamos el enlace otra vez." });
  }
  return (
    <Portada titulo="Revisa tu correo" bajada={`Te enviamos un enlace a ${email} para elegir tu contraseña. Vale durante una hora.`}>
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
