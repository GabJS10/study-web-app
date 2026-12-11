"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

/** Formulario mínimo de inicio de sesión o registro (correo y contraseña). */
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

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 p-6">
      <h1 className="font-display text-3xl font-medium">{mode === "signup" ? "Crear cuenta" : "Iniciar sesión"}</h1>
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        {mode === "signup" && (
          <label className="flex flex-col gap-1">
            Nombre
            <input name="name" required autoComplete="name" className="rounded-control border border-line bg-sheet px-3 py-2" />
          </label>
        )}
        <label className="flex flex-col gap-1">
          Correo
          <input name="email" type="email" required autoComplete="email" className="rounded-control border border-line bg-sheet px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1">
          Contraseña
          <input
            name="password"
            type="password"
            required
            minLength={8}
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            className="rounded-control border border-line bg-sheet px-3 py-2"
          />
        </label>
        {error && (
          <p role="alert" className="text-err">
            {error}
          </p>
        )}
        <button disabled={pending} className="rounded-control bg-accent px-3 py-2 font-medium text-on-accent disabled:opacity-50">
          {mode === "signup" ? "Crear cuenta" : "Entrar"}
        </button>
      </form>
      {mode === "signup" ? (
        <Link href="/login" className="underline">
          ¿Ya tienes cuenta? Inicia sesión
        </Link>
      ) : (
        <Link href="/signup" className="underline">
          ¿No tienes cuenta? Crea una
        </Link>
      )}
    </main>
  );
}
