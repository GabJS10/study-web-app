import type { Metadata } from "next";
import { Documentos } from "./documentos";

export const metadata: Metadata = { title: "Documentos · Atril" };

export default function DocumentosPage() {
  return <Documentos />;
}
