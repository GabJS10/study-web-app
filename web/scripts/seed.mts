// Crea el bucket y las colas en el AWS Emulator. Idempotente: el emulador se vacía al reiniciarse.
import { CreateBucketCommand, PutBucketCorsCommand } from "@aws-sdk/client-s3";
import { CreateQueueCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";
import { BUCKET, s3 } from "../lib/storage";
import { PDF_QUEUE, sqs } from "../lib/queue";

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

// CreateQueue con los mismos atributos es idempotente en SQS.
const dlq = (await sqs.send(new CreateQueueCommand({ QueueName: `${PDF_QUEUE}-dlq` }))).QueueUrl!;
const { Attributes } = await sqs.send(new GetQueueAttributesCommand({ QueueUrl: dlq, AttributeNames: ["QueueArn"] }));
const cola = await sqs.send(
  new CreateQueueCommand({
    QueueName: PDF_QUEUE,
    Attributes: { RedrivePolicy: JSON.stringify({ deadLetterTargetArn: Attributes!.QueueArn, maxReceiveCount: "3" }) },
  }),
);
console.log(`seed listo: bucket ${BUCKET}, cola ${cola.QueueUrl}, DLQ ${dlq}`);
