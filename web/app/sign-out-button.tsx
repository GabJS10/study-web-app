"use client";

import { authClient } from "@/lib/auth-client";

export function SignOutButton() {
  return (
    <button
      onClick={async () => {
        await authClient.signOut();
        // A /login con carga completa: un refresh volvía a dibujar /app sin sesión (redirect() en pleno render), y así
        // tampoco queda en memoria nada de la cuenta (pomodoro, caché del router).
        window.location.assign("/login");
      }}
      className="rounded-control border border-line bg-sheet px-3 py-2"
    >
      Cerrar sesión
    </button>
  );
}
