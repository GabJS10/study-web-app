// Ninguna prueba envía correos de verdad: con la verificación obligatoria (docs/plan-auth.md, bloque B) cada registro
// mandaría uno al SES del emulador. Las pruebas que miran los correos leen `vi.mocked(enviarCorreo).mock.calls`.
import { vi } from "vitest";

vi.mock("@/lib/correo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/correo")>()),
  enviarCorreo: vi.fn(async () => {}),
  avisarEnConsola: vi.fn(),
}));

// Las claves de OpenRouter de las pruebas se cifran aunque el .env no tenga el secreto.
process.env.AI_KEYS_SECRET ||= "0".repeat(64);
