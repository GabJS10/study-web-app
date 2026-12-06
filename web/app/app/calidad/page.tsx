import type { Metadata } from "next";
import { Calidad } from "./calidad";

export const metadata: Metadata = { title: "Calidad · Estudio" };

export default function CalidadPage() {
  return <Calidad />;
}
