import type { Metadata } from "next";
import { Perfil } from "./perfil";

export const metadata: Metadata = { title: "Perfil de estudio · Atril" };

export default function PerfilPage() {
  return <Perfil />;
}
