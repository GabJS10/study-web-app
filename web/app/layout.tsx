import type { Metadata } from "next";
import { IBM_Plex_Mono, Inter, Newsreader, Source_Serif_4 } from "next/font/google";
import { temaScript } from "@/lib/tema";
import "./globals.css";

// Fuentes del diseño «Mesa de estudio» (docs/plan-diseno.md): interfaz, títulos, cifras y lectura.
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });
const newsreader = Newsreader({ variable: "--font-newsreader", subsets: ["latin"], axes: ["opsz"], display: "swap" });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500"], display: "swap" });
const sourceSerif = Source_Serif_4({ variable: "--font-source-serif", subsets: ["latin"], display: "swap" });


export const metadata: Metadata = {
  title: "Estudio",
  description: "App de estudio con IA",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="es"
      className={`${inter.variable} ${newsreader.variable} ${plexMono.variable} ${sourceSerif.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: temaScript }} />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
