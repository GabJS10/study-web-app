// lib/correo.ts de verdad (vitest.setup.ts lo simula en las demás pruebas; docs/auth-adversarial.md, F5).
import { type SendEmailCommand, SESv2Client } from "@aws-sdk/client-sesv2";
import { afterEach, expect, it, vi } from "vitest";

const real = await vi.importActual<typeof import("./correo")>("./correo");
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("envía por SES desde SES_FROM, con el texto y el HTML; el nombre va escapado en el HTML", async () => {
  vi.stubEnv("SES_FROM", "Estudio <hola@estudio.test>");
  const send = vi.spyOn(SESv2Client.prototype, "send").mockResolvedValue({} as never);
  const c = real.correoBienvenida('<b>Ana</b> "x"', "https://app.test/api/auth/reset-password/tok?callbackURL=%2Frestablecer");
  await real.enviarCorreo({ para: "ana@test.local", ...c });
  const { input } = send.mock.calls[0][0] as SendEmailCommand;
  expect(input.FromEmailAddress).toBe("Estudio <hola@estudio.test>");
  expect(input.Destination?.ToAddresses).toEqual(["ana@test.local"]);
  expect(input.Content?.Simple?.Subject?.Data).toBe("Elige tu contraseña");
  expect(input.Content?.Simple?.Body?.Text?.Data).toContain("https://app.test/api/auth/reset-password/tok");
  expect(input.Content?.Simple?.Body?.Html?.Data).not.toContain("<b>Ana</b>");
  expect(input.Content?.Simple?.Body?.Html?.Data).toContain("&#60;b&#62;Ana");
});

it("sin SES_FROM, en desarrollo usa el remitente del emulador", () => {
  vi.stubEnv("SES_FROM", "");
  expect(real.remitente()).toBe(real.REMITENTE_LOCAL);
});
