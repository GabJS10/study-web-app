import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// El alias "@/..." de tsconfig, para importar route handlers en las pruebas.
export default defineConfig({ resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } } });
