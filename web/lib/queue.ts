import { GetQueueUrlCommand, SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";

export const PDF_QUEUE = "pdf-jobs";
export const sqs = new SQSClient({});

/** Al confirmar una subida se envía dentro de la transacción: sin espera, el worker podría leerlo antes de que termine. */
const ESPERA_S = 2;
const urls = new Map<string, string>();

/** Deja un mensaje JSON en la cola (por nombre). El worker de Python lo lee. */
export async function enviar(cola: string, mensaje: object) {
  let url = urls.get(cola);
  if (!url) {
    url = (await sqs.send(new GetQueueUrlCommand({ QueueName: cola }))).QueueUrl!;
    urls.set(cola, url);
  }
  await sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: JSON.stringify(mensaje), DelaySeconds: ESPERA_S }));
}
