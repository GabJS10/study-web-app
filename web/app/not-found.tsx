import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "No encontrado · Estudio" };

// Toda dirección que no existe (dentro o fuera de /app) llega aquí.
export default function NoEncontrado() {
  return (
    <main className="mx-auto flex max-w-md flex-1 flex-col justify-center gap-3 p-8">
      <h1 className="font-display text-2xl font-medium">Esta página no existe</h1>
      <p className="text-ink-2">Puede que la dirección esté mal escrita o que lo que buscabas se haya borrado.</p>
      <Link href="/app" className="w-fit rounded-control bg-accent px-3 py-1.5 text-sm font-medium text-on-accent focus-visible:outline-2 focus-visible:outline-accent">
        Ir a mis apuntes
      </Link>
    </main>
  );
}
