import type { Metadata } from "next";
import { Suspense } from "react";
import { Ficha } from "../../biblioteca/ficha";

export const metadata: Metadata = { title: "Libro · Atril" };

// cacheComponents: leer params va dentro de <Suspense>.
export default function LibroRoute({ params }: PageProps<"/app/l/[id]">) {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <LibroPorId params={params} />
    </Suspense>
  );
}

async function LibroPorId({ params }: { params: PageProps<"/app/l/[id]">["params"] }) {
  const { id } = await params;
  return <Ficha key={id} id={id} />;
}
