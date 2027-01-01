import type { Metadata } from "next";
import { Suspense } from "react";
import { Recordar } from "./recordar";

export const metadata: Metadata = { title: "Recordar · Atril" };

// cacheComponents: useSearchParams va dentro de <Suspense>.
export default function RecordarPage() {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <Recordar />
    </Suspense>
  );
}
