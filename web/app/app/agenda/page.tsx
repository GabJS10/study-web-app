import type { Metadata } from "next";
import { Agenda } from "./agenda";

export const metadata: Metadata = { title: "Agenda · Estudio" };

export default function AgendaPage() {
  return <Agenda />;
}
