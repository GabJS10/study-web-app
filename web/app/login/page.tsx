import { Suspense } from "react";
import { conGoogle } from "@/lib/auth";
import { AuthForm } from "../auth-form";

// Google vuelve aquí con ?error=… si no pudo entrar (docs/plan-auth.md, bloque C).
// cacheComponents: leer searchParams va dentro de <Suspense>.
export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <Suspense fallback={<AuthForm mode="login" google={conGoogle()} />}>
      <ConError searchParams={searchParams} />
    </Suspense>
  );
}

async function ConError({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { error } = await searchParams;
  return <AuthForm mode="login" google={conGoogle()} errorGoogle={typeof error === "string" ? error : undefined} />;
}
