import type { Metadata } from "next";
import { Suspense } from "react";
import { Reader } from "./reader";

export const metadata: Metadata = { title: "Lector · Estudio" };

// cacheComponents: leer params (y useSearchParams en el lector) va dentro de <Suspense>.
export default function ReaderRoute({ params }: PageProps<"/app/d/[id]">) {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <ReaderById params={params} />
    </Suspense>
  );
}

async function ReaderById({ params }: { params: PageProps<"/app/d/[id]">["params"] }) {
  const { id } = await params;
  return <Reader key={id} id={id} />;
}
