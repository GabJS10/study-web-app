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
  it("sin elegir (o con un valor raro) es oscuro; «sistema» sigue al del equipo, también si cambia", () => {
    const equipo = { matches: true, addEventListener: (_: string, cb: (e: Event) => void) => (cambio = () => cb(new Event("change"))) };
    let cambio = () => {};
    vi.stubGlobal("matchMedia", () => equipo); // equipo en claro
    const tema = (guardado?: string) => {
      if (guardado) localStorage.setItem(TEMA_KEY, guardado);
      new Function(temaScript)();
      return document.documentElement.dataset.theme;
    };
    expect(tema()).toBe("dark");
    expect(tema("<img onerror=x>")).toBe("dark");
    expect(tema("light")).toBe("light");
    expect(tema("sistema")).toBe("light");
    equipo.matches = false;
    cambio();
    expect(document.documentElement.dataset.theme).toBe("dark");
    // Sin nada guardado (localStorage falla), el cambio del equipo no pisa lo elegido en esta visita.
    localStorage.clear();
    document.documentElement.dataset.theme = "light";
    cambio();
    expect(document.documentElement.dataset.theme).toBe("light");
    vi.unstubAllGlobals();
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
