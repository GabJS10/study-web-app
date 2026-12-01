import type { Metadata } from "next";
import { Documentos } from "./documentos";

export const metadata: Metadata = { title: "Documentos · Estudio" };

export default function DocumentosPage() {
  return <Documentos />;
}
