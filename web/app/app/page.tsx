import type { Metadata } from "next";
import { Hoy } from "./hoy";

export const metadata: Metadata = { title: "Hoy · Estudio" };

export default function AppHome() {
  return <Hoy />;
}
