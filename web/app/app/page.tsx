import type { Metadata } from "next";
import { Inicio } from "./biblioteca/inicio";

export const metadata: Metadata = { title: "Inicio · Atril" };

export default function AppHome() {
  return <Inicio />;
}
