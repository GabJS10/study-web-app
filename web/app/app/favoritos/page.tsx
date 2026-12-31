import type { Metadata } from "next";
import { Suspense } from "react";
import { TodosLosLibros } from "../biblioteca/estante";

export const metadata: Metadata = { title: "Favoritos · Atril" };

// cacheComponents: los filtros se leen de la URL (useSearchParams), dentro de <Suspense>.
export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <TodosLosLibros favoritos />
    </Suspense>
  );
}
