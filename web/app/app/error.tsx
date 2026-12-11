"use client";

// Red de seguridad de /app: un fallo inesperado de una vista se ve aquí, con la barra lateral todavía disponible.
import Link from "next/link";
import { useEffect } from "react";

export default function ErrorDeLaApp({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <section role="alert" className="mx-auto flex max-w-md flex-col gap-3 p-8">
      <h1 className="font-display text-2xl font-medium">Algo salió mal</h1>
      <p className="text-ink-2">No se pudo mostrar esta pantalla. Lo que ya guardaste no se perdió.</p>
      <div className="flex gap-2">
        <button type="button" onClick={retry} className="rounded-control bg-accent px-3 py-1.5 text-sm font-medium text-on-accent focus-visible:outline-2 focus-visible:outline-accent">
          Reintentar
        </button>
        <Link href="/app" className="rounded-control border border-line px-3 py-1.5 text-sm text-ink-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-accent">
          Ir a Hoy
        </Link>
      </div>
    </section>
  );
}
