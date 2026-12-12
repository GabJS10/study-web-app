// Correos de la cuenta (docs/plan-auth.md, bloque B): verificar el correo y cambiar la contraseña, por SES.
// En local va al SES del AWS Emulator (AWS_ENDPOINT_URL), que no entrega nada: fuera de producción el enlace también
// sale en la consola del servidor para poder abrirlo. Nunca en producción: el enlace da acceso a la cuenta.
import { SendEmailCommand, SESv2Client } from "@aws-sdk/client-sesv2";

const ses = new SESv2Client({});

export type Correo = { para: string; asunto: string; texto: string; html: string };

export const REMITENTE_LOCAL = "no-reply@estudio.local";
/** SES_FROM; fuera de producción, si falta, el remitente que `make seed` da de alta en el emulador. */
export const remitente = () => process.env.SES_FROM || (process.env.NODE_ENV === "production" ? "" : REMITENTE_LOCAL);

// En producción sin remitente nadie podría crear su cuenta, y el error quedaría en el registro (los correos salen en
// segundo plano): mejor no arrancar (docs/auth-adversarial.md, F7). Durante `next build` todavía no hace falta.
if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build" && !process.env.SES_FROM)
  throw new Error("Falta SES_FROM: el remitente de los correos de la cuenta (.env).");

export async function enviarCorreo(c: Correo) {
  const from = remitente();
  if (!from) throw new Error("Falta SES_FROM: el remitente de los correos de la cuenta (.env).");
  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: from,
      Destination: { ToAddresses: [c.para] },
      Content: {
        Simple: {
          Subject: { Data: c.asunto, Charset: "UTF-8" },
          Body: { Text: { Data: c.texto, Charset: "UTF-8" }, Html: { Data: c.html, Charset: "UTF-8" } },
        },
      },
    }),
  );
}

/** Solo fuera de producción: el enlace en la consola, porque el SES del emulador no entrega correos. */
export function avisarEnConsola(asunto: string, para: string, url: string) {
  if (process.env.NODE_ENV !== "production") console.info(`[correo] ${asunto} → ${para}: ${url}`);
}

const escapar = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Texto y HTML simple, sin imágenes externas: un párrafo, el botón con el enlace y una nota. */
function plantilla(nombre: string, parrafo: string, boton: string, url: string, nota: string) {
  const hola = nombre ? `Hola, ${nombre}:` : "Hola:";
  return {
    texto: `${hola}\n\n${parrafo}\n\n${boton}: ${url}\n\n${nota}\n\nEstudio`,
    html: `<!doctype html><html lang="es"><body style="margin:0;background:#f4f1ea;font-family:Inter,Arial,sans-serif;color:#1c1b18">
<div style="max-width:480px;margin:0 auto;padding:32px 24px">
<p style="font-family:Georgia,serif;font-size:22px;margin:0 0 24px">Estudio</p>
<p style="margin:0 0 12px">${escapar(hola)}</p>
<p style="margin:0 0 24px;line-height:1.5">${escapar(parrafo)}</p>
<p style="margin:0 0 24px"><a href="${escapar(url)}" style="display:inline-block;background:#1d3f94;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">${escapar(boton)}</a></p>
<p style="margin:0;font-size:13px;color:#6e685c;line-height:1.5">${escapar(nota)}</p>
</div></body></html>`,
  };
}

export function correoBienvenida(nombre: string, url: string) {
  return {
    asunto: "Elige tu contraseña",
    ...plantilla(
      nombre,
      "Para terminar de crear tu cuenta, elige tu contraseña. El enlace vale durante una hora y sirve una sola vez.",
      "Elegir mi contraseña",
      url,
      "Si no pediste una cuenta en Estudio, puedes ignorar este correo: sin contraseña nadie puede entrar.",
    ),
  };
}

export function correoRecuperar(nombre: string, url: string) {
  return {
    asunto: "Cambia tu contraseña",
    ...plantilla(
      nombre,
      "Pediste cambiar la contraseña de tu cuenta. El enlace vale durante una hora y sirve una sola vez.",
      "Cambiar mi contraseña",
      url,
      "Si no lo pediste, puedes ignorar este correo: tu contraseña no cambia.",
    ),
  };
}
