import type { Metadata } from "next";
import { Suspense } from "react";
import { Sala } from "../../biblioteca/sala";

export const metadata: Metadata = { title: "Sala · Atril" };

// cacheComponents: leer params (y los filtros de la URL) va dentro de <Suspense>.
export default function SalaRoute({ params }: PageProps<"/app/s/[id]">) {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <SalaPorId params={params} />
    </Suspense>
  );
}

async function SalaPorId({ params }: { params: PageProps<"/app/s/[id]">["params"] }) {
  const { id } = await params;
  return <Sala key={id} id={id} />;
}
