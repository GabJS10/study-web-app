import type { Metadata } from "next";
import { Repaso } from "./repaso";

export const metadata: Metadata = { title: "Repaso · Estudio" };

export default function RepasoPage() {
  return <Repaso />;
}
