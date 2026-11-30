import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const BUCKET = process.env.S3_BUCKET ?? "study-files";
const EXPIRES = 15 * 60; // 00.2: los enlaces firmados vencen a los 15 minutos

// El AWS Emulator no soporta direcciones virtual-hosted: con endpoint local va path-style.
// WHEN_REQUIRED: si no, el SDK mete en la URL firmada el checksum de un cuerpo vacío y S3 real rechaza la subida.
export const s3 = new S3Client({ forcePathStyle: Boolean(process.env.AWS_ENDPOINT_URL), requestChecksumCalculation: "WHEN_REQUIRED" });

/** URL firmada tal como la usa el navegador. Con el emulador pasa por el proxy /_s3 de next.config.ts.
 * shortcut: el emulador usa un certificado autofirmado que cambia en cada arranque y el navegador no lo acepta;
 * en S3 real (sin AWS_ENDPOINT_URL) la URL va directa. */
export function paraNavegador(url: string) {
  const endpoint = process.env.AWS_ENDPOINT_URL;
  return endpoint && url.startsWith(endpoint) ? "/_s3" + url.slice(endpoint.length) : url;
}

/** Enlace para subir con PUT (nunca POST de formulario: el emulador no lo soporta). */
export function urlSubida(key: string, contentType: string) {
  return getSignedUrl(s3, new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType }), { expiresIn: EXPIRES });
}

export function urlLectura(key: string) {
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: EXPIRES });
}
