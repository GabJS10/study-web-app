import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Toaster } from "sonner";
import { auth } from "@/lib/auth";
import { Assistant } from "./assistant";
import { Anadir } from "./biblioteca/anadir";
import { Buscar } from "./buscar/buscar";
import { Confirmacion } from "./confirmar";
import { Pomodoro } from "./pomodoro";
import { Sidebar } from "./sidebar";
import { TransicionRuta } from "./transicion-ruta";

// Los avisos usan las variables de globals.css, así siguen el tema sin pasárselo a Sonner.
const COLORES_AVISO = {
  "--normal-bg": "var(--sheet)",
  "--normal-text": "var(--ink)",
  "--normal-border": "var(--line)",
  "--gray2": "var(--soft)", // el botón de cerrar, con el ratón encima
  "--gray5": "var(--line)",
  fontFamily: "inherit",
} as React.CSSProperties;

// cacheComponents está activo: la lectura de la sesión (cookies) va dentro de <Suspense>.
export default function AppLayout({ children }: LayoutProps<"/app">) {
  return (
    <Suspense fallback={<p className="p-6 text-muted">Cargando…</p>}>
      <RequireSession>
        <Toaster position="top-center" closeButton containerAriaLabel="Avisos" toastOptions={{ closeButtonAriaLabel: "Cerrar aviso", descriptionClassName: "text-ink-2!" }} style={COLORES_AVISO} />
        {/* Solo scrollean la barra y el contenido, nunca la ventana: el alto es el de la pantalla.
            `relative` en cada zona con scroll: sin él, los textos sr-only (absolutos) se salen y alargan la ventana. */}
        <div className="flex h-dvh bg-app text-ink">
          <Sidebar />
          <main className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
            <div className="flex items-center justify-end gap-2 px-3.5 pt-2">
              <PomodoroDeLaCuenta />
              <Assistant />
            </div>
            <TransicionRuta>{children}</TransicionRuta>
          </main>
          <Buscar />
          <Anadir />
          <Confirmacion />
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
