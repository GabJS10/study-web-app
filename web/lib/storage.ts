import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export const BUCKET = process.env.S3_BUCKET ?? "study-files";
const EXPIRES = 15 * 60; // 00.2: los enlaces firmados vencen a los 15 minutos

// El AWS Emulator no soporta direcciones virtual-hosted: con endpoint local va path-style.
export const s3 = new S3Client({ forcePathStyle: Boolean(process.env.AWS_ENDPOINT_URL) });

/** Enlace para subir con PUT (nunca POST de formulario: el emulador no lo soporta). */
export function urlSubida(key: string, contentType: string) {
  return getSignedUrl(s3, new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType }), { expiresIn: EXPIRES });
}

export function urlLectura(key: string) {
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: EXPIRES });
}
