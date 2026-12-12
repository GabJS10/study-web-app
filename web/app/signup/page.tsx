import { connection } from "next/server";
import { Suspense } from "react";
import { conGoogle } from "@/lib/auth";
import { AuthForm } from "../auth-form";

// conGoogle() lee el entorno al arrancar, no al compilar (docs/auth-adversarial.md, F9): connection() lo vuelve dinámico.
export default function SignupPage() {
  return (
    <Suspense fallback={<AuthForm mode="signup" />}>
      <ConGoogle />
    </Suspense>
  );
}

async function ConGoogle() {
  await connection();
  return <AuthForm mode="signup" google={conGoogle()} />;
}
