import { Suspense } from "react";
import { conGoogle } from "@/lib/auth";
import { AuthForm } from "../auth-form";

// Google, o un enlace del correo vencido, vuelve aquí con ?error=… (docs/plan-auth.md y docs/auth-adversarial.md, F6).
// cacheComponents: leer searchParams va dentro de <Suspense>. El respaldo es estático: conGoogle() lee el entorno al
// arrancar, no al compilar, así que solo se mira dentro (F9).
export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <Suspense fallback={<AuthForm mode="login" />}>
      <ConError searchParams={searchParams} />
    </Suspense>
  );
}

async function ConError({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { error } = await searchParams;
  return <AuthForm mode="login" google={conGoogle()} errorInicial={typeof error === "string" ? error : undefined} />;
}
