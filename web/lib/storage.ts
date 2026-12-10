import { randomUUID } from "node:crypto";
import { access, mkdir, rename, rm, writeFile } from "node:fs/promises";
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

/** Escribe en un temporal y lo renombra: nunca queda un archivo a medias con el nombre bueno, ni el temporal. */
async function escribir(dest: string, data: Uint8Array | string) {
  const tmp = `${dest}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, data);
    await rename(tmp, dest);
  } finally {
    await rm(tmp, { force: true }).catch(() => {}); // tras el rename ya no existe; si la limpieza falla, vale el error original
  }
}

/** Una copia está completa si están el archivo y su tipo (el tipo se escribe antes: sin archivo, se repara). */
export const copiaCompleta = (dest: string) => Promise.all([access(dest), access(dest + TIPO)]).then(() => true, () => false);

/** Solo en desarrollo (S3_LOCAL_MIRROR, lo define el Makefile): copia el objeto al espejo local, porque el AWS
 * Emulator guarda S3 solo en memoria. Si falla lanza: quien confirma la subida no la da por buena sin la copia.
 * `etag`: la versión que se comprobó (HeadObject); si el objeto cambió desde entonces, falla en vez de copiar otro. */
export async function espejar(key: string, etag?: string) {
  const dir = process.env.S3_LOCAL_MIRROR;
  if (!dir) return;
  try {
    // La ruta y la carpeta primero: si fallan, no se descarga nada.
    const dest = rutaEspejo(dir, key);
    await mkdir(path.dirname(dest), { recursive: true });
    const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key, IfMatch: etag }));
    const bytes = await obj.Body!.transformToByteArray(); // consume el cuerpo entero: no queda un flujo abierto
    await escribir(dest + TIPO, obj.ContentType ?? "application/octet-stream");
    await escribir(dest, bytes);
  } catch (e) {
    console.error(`espejo local de S3: no se pudo copiar ${key}`, e);
    throw new ApiErr(500, "internal_error", "No se pudo guardar la copia local del archivo. Vuelve a intentarlo.");
  }
}
