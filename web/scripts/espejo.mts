// make espejo: baja del bucket al espejo local (S3_LOCAL_MIRROR) todo lo que falte. Sirve para lo subido antes de
// activar el espejo o si se borró algo de él, mientras el emulador no se haya reiniciado (no confirma nada otra vez).
import { access } from "node:fs/promises";
import { ListObjectsV2Command } from "@aws-sdk/client-s3";
import { BUCKET, espejar, rutaEspejo, s3 } from "../lib/storage";

const dir = process.env.S3_LOCAL_MIRROR;
if (!dir) throw new Error("Falta S3_LOCAL_MIRROR (usa make espejo, que la define).");
let copiados = 0;
let token: string | undefined;
do {
  const r = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, ContinuationToken: token }));
  for (const { Key } of r.Contents ?? []) {
    const falta = await access(rutaEspejo(dir, Key!)).then(() => false, () => true);
    if (falta) {
      await espejar(Key!);
      copiados++;
    }
  }
  token = r.NextContinuationToken;
} while (token);
console.log(`espejo listo: ${copiados} archivos copiados a ${dir}`);
