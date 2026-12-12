import type { Metadata } from "next";
import { Suspense } from "react";
import { Portada } from "../auth-form";
import { Restablecer } from "./restablecer";

export const metadata: Metadata = { title: "Elige tu contraseña · Estudio" };

// Better Auth llega aquí desde el enlace del correo con ?token=…, o con ?error=INVALID_TOKEN si venció o ya se usó.
// cacheComponents: leer searchParams va dentro de <Suspense>.
export default function RestablecerPage({ searchParams }: PageProps<"/restablecer">) {
  return (
    <Suspense fallback={<Portada titulo="Elige tu contraseña" bajada="Cargando…">{null}</Portada>}>
      <ConToken searchParams={searchParams} />
    </Suspense>
  );
}

async function ConToken({ searchParams }: { searchParams: PageProps<"/restablecer">["searchParams"] }) {
  const { token, error } = await searchParams;
  return <Restablecer token={typeof token === "string" && !error ? token : null} />;
}
