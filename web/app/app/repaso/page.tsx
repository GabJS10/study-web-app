import type { Metadata } from "next";
import { Suspense } from "react";
import { Repaso } from "./repaso";

export const metadata: Metadata = { title: "Repaso · Estudio" };

// cacheComponents: useSearchParams va dentro de <Suspense>.
export default function RepasoPage() {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <Repaso />
    </Suspense>
  );
}
