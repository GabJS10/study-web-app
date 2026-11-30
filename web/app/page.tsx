import { headers } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { auth } from "@/lib/auth";
import { SignOutButton } from "./sign-out-button";

// cacheComponents está activo: lo que lee la petición (cookies de sesión) va dentro de <Suspense>.
export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 p-6">
      <Suspense fallback={<p>Cargando…</p>}>
        <SessionStatus />
      </Suspense>
    </main>
  );
}

async function SessionStatus() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session)
    return (
      <>
        <p>
          Sesión iniciada como <strong>{session.user.email}</strong>
        </p>
        <Link href="/app" className="underline">
          Ir a mis apuntes
        </Link>
        <SignOutButton />
      </>
    );
  return (
    <>
      <p>No has iniciado sesión.</p>
      <Link href="/login" className="underline">
        Iniciar sesión
      </Link>
      <Link href="/signup" className="underline">
        Crear cuenta
      </Link>
    </>
  );
}
