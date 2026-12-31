import type { Metadata } from "next";
import { Cuadernos } from "./cuadernos";

export const metadata: Metadata = { title: "Cuadernos · Atril" };

export default function CuadernosPage() {
  return <Cuadernos />;
}
