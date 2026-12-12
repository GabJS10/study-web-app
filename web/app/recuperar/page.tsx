import type { Metadata } from "next";
import { Recuperar } from "./recuperar";

export const metadata: Metadata = { title: "Recuperar la contraseña · Estudio" };

export default function RecuperarPage() {
  return <Recuperar />;
}
