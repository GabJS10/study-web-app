import type { Metadata } from "next";
import { Perfil } from "./perfil";

export const metadata: Metadata = { title: "Ajustes · Atril" };

export default function PerfilPage() {
  return <Perfil />;
}
