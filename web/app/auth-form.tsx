"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

/** Entrar o crear cuenta con correo y contraseña, con el diseño «Portada» (docs/plan-auth.md, bloque A). */
export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email"));
    const password = String(f.get("password"));
    setPending(true);
    const { error } =
      mode === "signup"
        ? await authClient.signUp.email({ email, password, name: String(f.get("name")) })
        : await authClient.signIn.email({ email, password });
    setPending(false);
    if (error) return setError(error.message ?? "No se pudo continuar.");
    router.push("/app");
    router.refresh();
  }

  const field =
    "h-11 border-0 border-b border-muted bg-transparent px-0.5 font-sans text-base tracking-normal text-ink normal-case placeholder:text-muted focus-visible:border-accent focus-visible:outline-none";
  const label = "etiqueta flex flex-col gap-1.5";
  return (
    <div className="flex flex-1 flex-wrap bg-sheet text-ink">
      {/* Portada (docs/plan-auth.md, bloque A): lo que es la app, en tinta azul. En móvil va arriba y se acorta. */}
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
            <h1 className="font-display text-[34px] leading-tight font-medium">{mode === "signup" ? "Crear cuenta" : "Entrar"}</h1>
            <p className="text-ink-2">{mode === "signup" ? "Solo necesitas un correo y una contraseña." : "Con el correo de tu cuenta."}</p>
          </div>
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            {mode === "signup" && (
              <label className={label}>
                Nombre
                <input name="name" required autoComplete="name" className={field} />
              </label>
            )}
            <label className={label}>
              Correo
              <input name="email" type="email" required autoComplete="email" placeholder="tu@correo.com" className={field} />
            </label>
            <label className={label}>
              {mode === "signup" ? "Contraseña · mín. 8" : "Contraseña"}
              <input
                name="password"
                type="password"
                required
                minLength={8}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                className={field}
              />
            </label>
            {error && (
              <p role="alert" className="rounded-control bg-err-soft px-3 py-2 text-err">
                {error}
              </p>
            )}
            <button disabled={pending} className="mt-3 h-11 rounded-control bg-accent px-3 font-medium text-on-accent hover:opacity-90 disabled:opacity-50">
              {mode === "signup" ? "Crear cuenta" : "Entrar"}
            </button>
          </form>
          <p className="text-ink-2">
            {mode === "signup" ? "¿Ya tienes cuenta? " : "¿Primera vez? "}
            <Link href={mode === "signup" ? "/login" : "/signup"} className="text-accent-ink underline underline-offset-[3px]">
              {mode === "signup" ? "Entra" : "Crea tu cuenta"}
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
