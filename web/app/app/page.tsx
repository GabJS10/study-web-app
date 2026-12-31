import type { Metadata } from "next";
import { Hoy } from "./hoy";

export const metadata: Metadata = { title: "Hoy · Atril" };

export default function AppHome() {
  return <Hoy />;
}
