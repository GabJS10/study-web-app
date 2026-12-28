"use client";

// Poner la contraseña nueva con el token del enlace (docs/plan-auth.md, bloque B). Al guardarla, Better Auth cierra
// todas las sesiones abiertas (revokeSessionsOnPasswordReset).
import Link from "next/link";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { ALERTA, AVISO, BOTON, CAMPO, ETIQUETA, llamar, mensajeDeError, Portada } from "../auth-form";

export function Restablecer({ token }: { token: string | null }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [hecho, setHecho] = useState(false);

  if (!token)
    return (
      <Portada titulo="El enlace ya no vale" bajada="Venció o ya se usó. Los enlaces para elegir la contraseña valen una hora y una sola vez.">
        <Link href="/recuperar" className={BOTON}>
          Pedir otro enlace
        </Link>
      </Portada>
    );

  if (hecho)
    return (
      <Portada titulo="Contraseña guardada" bajada="Tu correo quedó confirmado y cerramos las sesiones abiertas en otros dispositivos.">
        <p role="status" className={AVISO}>
          Ya puedes entrar con la contraseña nueva.
        </p>
        <Link href="/login" className={BOTON}>
          Entrar
        </Link>
      </Portada>
    );

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const nueva = String(f.get("password"));
    if (nueva !== String(f.get("confirm"))) return setError("Las dos contraseñas no coinciden.");
    setPending(true);
    setError("");
    const { error } = await llamar(() => authClient.resetPassword({ newPassword: nueva, token: token! }));
    setPending(false);
    if (error) return setError(error.code === "INVALID_TOKEN" ? "El enlace venció o ya se usó. Pide otro." : mensajeDeError(error));
    setHecho(true);
  }

  return (
    <Portada titulo="Elige tu contraseña" bajada="Escríbela dos veces. Al guardarla se cierran las sesiones abiertas.">
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <label className={ETIQUETA}>
          Contraseña nueva (mínimo 8 caracteres)
          <input name="password" type="password" required minLength={8} autoComplete="new-password" className={CAMPO} />
        </label>
        <label className={ETIQUETA}>
          Repítela
          <input name="confirm" type="password" required minLength={8} autoComplete="new-password" className={CAMPO} />
        </label>
        {error && (
          <p role="alert" className={ALERTA}>
            {error}{" "}
            {error.includes("Pide otro") && (
              <Link href="/recuperar" className="underline">
                Pedir otro enlace
              </Link>
            )}
          </p>
        )}
        <button disabled={pending} className={`${BOTON} mt-3`}>
          Guardar la contraseña
        </button>
      </form>
    </Portada>
  );
}
