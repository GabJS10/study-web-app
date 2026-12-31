import type { Metadata } from "next";
import { Cormorant_Garamond, Inter, Source_Serif_4 } from "next/font/google";
import { temaScript } from "@/lib/tema";
import "./globals.css";

// Fuentes de Atril: Inter en la interfaz, Cormorant Garamond en los títulos y Source Serif 4 en el texto de lectura.
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });
const cormorant = Cormorant_Garamond({ variable: "--font-cormorant", subsets: ["latin"], weight: ["500", "600"], style: ["normal", "italic"], display: "swap" });
const sourceSerif = Source_Serif_4({ variable: "--font-source-serif", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: "Atril",
  description: "Tu biblioteca para leer, subrayar y preguntar a tus libros",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="es"
      className={`${inter.variable} ${cormorant.variable} ${sourceSerif.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: temaScript }} />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
