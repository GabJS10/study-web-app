import type { Metadata } from "next";
import { Suspense } from "react";
import { Buscar } from "./buscar";

export const metadata: Metadata = { title: "Buscar · Estudio" };

// cacheComponents: useSearchParams va dentro de <Suspense>.
export default function BuscarPage() {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <Buscar />
    </Suspense>
  );
}
