import type { Metadata } from "next";
import { Calidad } from "./calidad";

export const metadata: Metadata = { title: "Comparar modelos · Atril" };

export default function CalidadPage() {
  return <Calidad />;
}
