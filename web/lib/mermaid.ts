/** Dibuja un diagrama Mermaid y devuelve el SVG (lanza si el código es inválido). Carga mermaid (~1 MB) solo cuando hace falta. */
export async function renderMermaid(id: string, code: string): Promise<string> {
  const mermaid = (await import("mermaid")).default;
  const dark = document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
  // securityLevel "strict": Mermaid sanea el SVG (sin scripts ni HTML en las etiquetas).
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "neutral" });
  return (await mermaid.render(id, code)).svg;
}
