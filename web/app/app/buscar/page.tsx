import { redirect } from "next/navigation";
import { Suspense } from "react";

// Buscar es una ventana sobre cualquier pantalla (buscar.tsx). Esta ruta queda para los enlaces guardados.
// cacheComponents: leer searchParams va dentro de <Suspense>.
export default function BuscarPage({ searchParams }: PageProps<"/app/buscar">) {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <AbrirEnHoy searchParams={searchParams} />
    </Suspense>
  );
}

async function AbrirEnHoy({ searchParams }: { searchParams: PageProps<"/app/buscar">["searchParams"] }): Promise<never> {
  const { q, materia } = await searchParams;
  redirect(`/app?${new URLSearchParams({ buscar: typeof q === "string" ? q : "", ...(typeof materia === "string" && { materia }) })}`);
}
