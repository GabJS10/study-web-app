import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ApiErr } from "./http";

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

/** Archivo del espejo local para una clave; nunca fuera del directorio (las claves las arma el servidor, igual se comprueba). */
export function rutaEspejo(dir: string, key: string) {
  const base = path.resolve(dir);
  const dest = path.resolve(base, key);
  if (!dest.startsWith(base + path.sep)) throw new Error(`clave fuera del espejo: ${key}`);
  return dest;
}
export const TIPO = ".content-type"; // al lado de cada archivo: su Content-Type, para restaurarlo igual

/** Solo en desarrollo (S3_LOCAL_MIRROR, lo define el Makefile): copia el objeto al espejo local, porque el AWS
 * Emulator guarda S3 solo en memoria. Si falla lanza: quien confirma la subida no la da por buena sin la copia. */
export async function espejar(key: string) {
  const dir = process.env.S3_LOCAL_MIRROR;
  if (!dir) return;
  try {
    const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    const dest = rutaEspejo(dir, key);
    await mkdir(path.dirname(dest), { recursive: true });
    // Primero a un temporal y luego se renombra: nunca queda una copia a medias con el nombre bueno.
    const tmp = `${dest}.${randomUUID()}.tmp`;
    await writeFile(tmp, await obj.Body!.transformToByteArray());
    await rename(tmp, dest);
    await writeFile(dest + TIPO, obj.ContentType ?? "application/octet-stream");
  } catch (e) {
    console.error(`espejo local de S3: no se pudo copiar ${key}`, e);
    throw new ApiErr(500, "internal_error", "No se pudo guardar la copia local del archivo. Vuelve a intentarlo.");
  }
}
