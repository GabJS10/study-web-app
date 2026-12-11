import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense, ViewTransition } from "react";
import { auth } from "@/lib/auth";
import { Assistant } from "./assistant";
import { Pomodoro } from "./pomodoro";
import { Sidebar } from "./sidebar";

// cacheComponents está activo: la lectura de la sesión (cookies) va dentro de <Suspense>.
export default function AppLayout({ children }: LayoutProps<"/app">) {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <RequireSession>
        {/* Solo scrollean la barra y el contenido, nunca la ventana: el alto es el de la pantalla. */}
        <div className="flex h-dvh bg-app text-ink">
          <Sidebar />
          <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
            <div className="flex items-center justify-end gap-2 px-3.5 pt-2">
              <PomodoroDeLaCuenta />
              <Assistant />
            </div>
            {/* Al cambiar de página de la app, el contenido se funde con el nuevo (--dur-2, app/globals.css). */}
            <ViewTransition>{children}</ViewTransition>
          </main>
        </div>
      </RequireSession>
    </Suspense>
  );
}

async function RequireSession({ children }: { children: React.ReactNode }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  return children;
}

// El pomodoro guarda su estado por cuenta: necesita saber de quién es la sesión.
async function PomodoroDeLaCuenta() {
  const session = await auth.api.getSession({ headers: await headers() });
  return session ? <Pomodoro userId={session.user.id} /> : null;
}
