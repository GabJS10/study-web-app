import { Suspense } from "react";
import { PageView } from "./page-view";

// cacheComponents: leer params va dentro de <Suspense> para que la navegación muestre algo al instante.
export default function PageRoute({ params }: PageProps<"/app/p/[id]">) {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <PageById params={params} />
    </Suspense>
  );
}

async function PageById({ params }: { params: PageProps<"/app/p/[id]">["params"] }) {
  const { id } = await params;
  // key: al cambiar de página se reinicia todo el estado (guardado, editor, conflicto).
  return <PageView key={id} id={id} />;
}
