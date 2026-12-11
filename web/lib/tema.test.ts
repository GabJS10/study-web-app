// @vitest-environment jsdom
// El script del <head> aplica solo valores válidos del tema guardado (docs/plan-diseno.md, bloque A).
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { aplicarTema, TEMA_KEY, temaScript } from "./tema";

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe("script del tema", () => {
  it("pone data-theme con «dark» o «light» e ignora cualquier otro valor", () => {
    localStorage.setItem(TEMA_KEY, "dark");
    new Function(temaScript)();
    expect(document.documentElement.dataset.theme).toBe("dark");

    delete document.documentElement.dataset.theme;
    localStorage.setItem(TEMA_KEY, "<img onerror=x>");
    new Function(temaScript)();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("globals.css apaga los desplazamientos con «reducir movimiento»", () => {
    const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*transition-duration: 1ms/);
  });
});

describe("aplicarTema", () => {
  it("cambia el tema dentro de document.startViewTransition si existe, y sin él también", () => {
    aplicarTema("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    const vt = vi.fn((cb: () => void) => cb());
    Object.assign(document, { startViewTransition: vt });
    try {
      aplicarTema("light");
      expect(vt).toHaveBeenCalledOnce();
      expect(document.documentElement.dataset.theme).toBe("light");
    } finally {
      delete (document as { startViewTransition?: unknown }).startViewTransition;
    }
  });
});
