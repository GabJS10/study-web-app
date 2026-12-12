import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// El alias "@/..." de tsconfig, para importar route handlers en las pruebas.
// vitest.setup.ts: ninguna prueba envía correos de verdad (lib/correo.ts va simulado).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: { setupFiles: ["./vitest.setup.ts"] },
});
