import { GetQueueUrlCommand, SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";

export const PDF_QUEUE = "pdf-jobs";
export const sqs = new SQSClient({});

const urls = new Map<string, string>();

/** Deja un mensaje JSON en la cola (por nombre). El worker de Python lo lee. */
export async function enviar(cola: string, mensaje: object) {
  let url = urls.get(cola);
  if (!url) {
    url = (await sqs.send(new GetQueueUrlCommand({ QueueName: cola }))).QueueUrl!;
    urls.set(cola, url);
  }
  await sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: JSON.stringify(mensaje) }));
}
