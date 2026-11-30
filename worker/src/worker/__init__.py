"""Worker de PDFs. Sprint 0: lee la cola, valida el mensaje y lo borra.

Un mensaje inválido no se borra: SQS lo reintenta y, tras maxReceiveCount (3), lo mueve a la DLQ.
La extracción de texto y los vectores llegan en las fases siguientes.
"""

import json
import logging
import uuid

import boto3

QUEUE = "pdf-jobs"
log = logging.getLogger("worker")


def validar(body: str) -> dict:
    """Devuelve el mensaje {document_id, user_id, s3_key} o lanza ValueError."""
    try:
        msg = json.loads(body)
    except json.JSONDecodeError as e:
        raise ValueError(f"no es JSON: {e}") from None
    if not isinstance(msg, dict):
        raise ValueError("el mensaje no es un objeto")
    doc, user, key = msg.get("document_id"), msg.get("user_id"), msg.get("s3_key")
    if not (isinstance(user, str) and user):
        raise ValueError("falta user_id")
    try:
        uuid.UUID(str(doc))
    except ValueError:
        raise ValueError("document_id no es un UUID") from None
    if key != f"pdfs/{user}/{doc}.pdf":  # la API arma la clave así (esquema 0001_mvp)
        raise ValueError("s3_key no corresponde al documento")
    return {"document_id": doc, "user_id": user, "s3_key": key}


def procesar(sqs, queue_url: str) -> int:
    """Una ronda de long polling. Devuelve cuántos mensajes se borraron."""
    borrados = 0
    for m in sqs.receive_message(QueueUrl=queue_url, MaxNumberOfMessages=10, WaitTimeSeconds=20).get("Messages", []):
        try:
            msg = validar(m["Body"])
        except ValueError as e:
            log.warning("mensaje inválido %s: %s (no se borra; irá a la DLQ)", m["MessageId"], e)
            continue
        log.info("documento %s de %s listo para procesar (%s)", msg["document_id"], msg["user_id"], msg["s3_key"])
        sqs.delete_message(QueueUrl=queue_url, ReceiptHandle=m["ReceiptHandle"])
        borrados += 1
    return borrados


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    sqs = boto3.client("sqs")
    url = sqs.get_queue_url(QueueName=QUEUE)["QueueUrl"]
    log.info("escuchando %s", url)
    while True:
        procesar(sqs, url)
