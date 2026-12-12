// Crea el bucket, las colas y el remitente de SES en el AWS Emulator y, con S3_LOCAL_MIRROR, sube lo que haya en el espejo local.
// Idempotente: el emulador se vacía al reiniciarse.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { CreateBucketCommand, HeadObjectCommand, PutBucketCorsCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { CreateQueueCommand, GetQueueAttributesCommand, SetQueueAttributesCommand } from "@aws-sdk/client-sqs";
import { BUCKET, s3, TIPO } from "../lib/storage";
import { PDF_QUEUE, sqs } from "../lib/queue";
import { CreateEmailIdentityCommand, PutAccountDetailsCommand, SESv2Client } from "@aws-sdk/client-sesv2";
import { remitente } from "../lib/correo";

try {
  await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
} catch (e) {
  if ((e as Error).name !== "BucketAlreadyOwnedByYou") throw e;
}
await s3.send(
  new PutBucketCorsCommand({
    Bucket: BUCKET,
    CORSConfiguration: {
      CORSRules: [{ AllowedOrigins: ["http://localhost:3000"], AllowedMethods: ["PUT", "GET"], AllowedHeaders: ["*"], MaxAgeSeconds: 3000 }],
    },
  }),
);

// CreateQueue sin atributos es idempotente; la política va aparte para poder cambiarla en una cola que ya existe.
const dlq = (await sqs.send(new CreateQueueCommand({ QueueName: `${PDF_QUEUE}-dlq` }))).QueueUrl!;
const { Attributes } = await sqs.send(new GetQueueAttributesCommand({ QueueUrl: dlq, AttributeNames: ["QueueArn"] }));
const cola = (await sqs.send(new CreateQueueCommand({ QueueName: PDF_QUEUE }))).QueueUrl!;
// maxReceiveCount = MAX_INTENTOS del worker (worker/src/worker/proceso.py).
await sqs.send(
  new SetQueueAttributesCommand({
    QueueUrl: cola,
    Attributes: { RedrivePolicy: JSON.stringify({ deadLetterTargetArn: Attributes!.QueueArn, maxReceiveCount: "5" }) },
  }),
);

// El emulador perdió todo al reiniciarse: lo del espejo vuelve al bucket. Solo lo que falta: si el emulador siguió en
// marcha, lo que tiene es lo vigente y no se pisa con la copia.
let restaurados = 0;
const dir = process.env.S3_LOCAL_MIRROR;
if (dir) {
  const archivos = await readdir(dir, { recursive: true, withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return []; // todavía no se subió nada
    throw e;
  });
  for (const f of archivos) {
    if (!f.isFile() || f.name.endsWith(TIPO) || f.name.endsWith(".tmp")) continue;
    const file = path.join(f.parentPath, f.name);
    const tipo = await readFile(file + TIPO, "utf8").catch(() => undefined);
    const Key = path.relative(dir, file).split(path.sep).join("/");
    const esta = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key })).then(
      () => true,
      (e: { $metadata?: { httpStatusCode?: number } }) => {
        if (e.$metadata?.httpStatusCode === 404) return false;
        throw e;
      },
    );
    if (esta) continue;
    await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key, Body: await readFile(file), ContentType: tipo }));
    restaurados++;
  }
}
console.log(`seed listo: bucket ${BUCKET}${dir ? ` (${restaurados} archivos del espejo)` : ""}, cola ${cola}, DLQ ${dlq}`);

// Remitente de los correos de la cuenta (lib/correo.ts). Solo la dirección, sin el nombre visible si lo hubiera.
const ses = new SESv2Client({});
const desde = remitente().replace(/^.*<(.+)>$/, "$1");
try {
  await ses.send(new CreateEmailIdentityCommand({ EmailIdentity: desde }));
} catch (e) {
  if ((e as Error).name !== "AlreadyExistsException") throw e;
}
// El emulador imita el modo de prueba de SES: solo envía a direcciones verificadas, y rechazaría el correo de cualquier
// cuenta nueva. Aquí se activa al momento. Solo para el emulador: en AWS esta llamada es una solicitud que AWS revisa
// (docs/pendientes.md, punto 17).
await ses.send(
  new PutAccountDetailsCommand({
    MailType: "TRANSACTIONAL",
    WebsiteURL: "http://localhost:3000",
    UseCaseDescription: "Correos de la cuenta en desarrollo (AWS Emulator).",
    ProductionAccessEnabled: true,
  }),
);
