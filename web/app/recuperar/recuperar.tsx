"use client";

// Pedir el enlace para cambiar la contraseña (docs/plan-auth.md, bloque B). La respuesta es siempre la misma, exista o
// no la cuenta: así nadie averigua qué correos están registrados.
import Link from "next/link";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { ALERTA, AVISO, BOTON, CAMPO, ENLACE, ETIQUETA, llamar, mensajeDeError, Portada } from "../auth-form";

export function Recuperar() {
  const [pending, setPending] = useState(false);
  const [estado, setEstado] = useState<{ ok: boolean; texto: string } | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email"));
    setPending(true);
    const { error } = await llamar(() => authClient.requestPasswordReset({ email, redirectTo: "/restablecer" }));
    setPending(false);
    setEstado(error ? { ok: false, texto: mensajeDeError(error) } : { ok: true, texto: "Si el correo tiene cuenta, te enviamos un enlace. Vale durante una hora." });
  }

  return (
    <Portada titulo="Recuperar la contraseña" bajada="Escribe el correo de tu cuenta y te enviamos un enlace para poner una nueva.">
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <label className={ETIQUETA}>
          Correo
          <input name="email" type="email" required autoComplete="email" placeholder="tu@correo.com" className={CAMPO} />
        </label>
        {estado && (
          <p role={estado.ok ? "status" : "alert"} className={estado.ok ? AVISO : ALERTA}>
            {estado.texto}
          </p>
        )}
        <button disabled={pending} className={`${BOTON} mt-3`}>
          Enviar el enlace
        </button>
      </form>
      <p className="text-ink-2">
        ¿La recordaste?{" "}
        <Link href="/login" className={ENLACE}>
          Entra
        </Link>
      </p>
    </Portada>
  );
}
