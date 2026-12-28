import { redirect } from "next/navigation";

// La app no tiene portada propia: /app abre Hoy y, sin sesión, proxy.ts manda a /login.
export default function Home() {
  redirect("/app");
}
