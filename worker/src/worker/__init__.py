"""Worker de PDFs: lee la cola, procesa cada documento (texto y fragmentos, luego vectores) y borra el mensaje.

Un mensaje inválido no se borra: SQS lo reintenta y, tras maxReceiveCount (5), lo mueve a la DLQ.
Un fallo transitorio (red, 5xx, 429) tampoco: vuelve a la cola con una espera cada vez más larga; al quinto intento
el documento queda en error (o listo pero sin asistente, si lo que falló fueron los vectores).
"""

import json
import os
import logging
import uuid

import boto3
from botocore.config import Config
import psycopg

from .clave import secreto
from .embed import Transitorio, openrouter
from .proceso import MAX_INTENTOS, procesar_documento

QUEUE = "pdf-jobs"
BUCKET = os.environ.get("S3_BUCKET", "study-files")
VISIBILIDAD_S = 300  # mientras se procesa, el mensaje no vuelve a la cola (un PDF grande tarda más de 30 s)
REINTENTOS_S = (30, 120, 300)  # tras un fallo transitorio el mensaje vuelve antes; más tarde en cada recepción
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


def espera_reintento(recepciones: int) -> int:
    """Segundos hasta que el mensaje vuelve, según cuántas veces se recibió (un 429 suele durar más que 30 s)."""
    return REINTENTOS_S[min(max(recepciones, 1), len(REINTENTOS_S)) - 1]


def procesar(sqs, queue_url: str, manejar=None) -> int:
    """Una ronda de long polling. `manejar(msg)` procesa un mensaje válido (si es None, solo se valida).
    Devuelve cuántos mensajes se borraron."""
    borrados = 0
    # De a uno: la visibilidad se amplía al empezar cada mensaje, y uno que espera en el lote podría reaparecer.
    recibir = {"QueueUrl": queue_url, "MaxNumberOfMessages": 1, "WaitTimeSeconds": 20, "AttributeNames": ["ApproximateReceiveCount"]}
    for m in sqs.receive_message(**recibir).get("Messages", []):
        try:
            msg = validar(m["Body"])
        except ValueError as e:
            log.warning("mensaje inválido %s: %s (no se borra; irá a la DLQ)", m["MessageId"], e)
            continue
        if manejar is not None:
            sqs.change_message_visibility(QueueUrl=queue_url, ReceiptHandle=m["ReceiptHandle"], VisibilityTimeout=VISIBILIDAD_S)
            try:
                manejar(msg)
            except Transitorio as e:
                espera = espera_reintento(int(m.get("Attributes", {}).get("ApproximateReceiveCount", 1)))
                log.warning("documento %s: %s (vuelve a la cola en %d s)", msg["document_id"], e, espera)
                sqs.change_message_visibility(QueueUrl=queue_url, ReceiptHandle=m["ReceiptHandle"], VisibilityTimeout=espera)
                continue
            except Exception:
                log.exception("documento %s: error inesperado (vuelve a la cola)", msg["document_id"])
                continue
        else:
            log.info("documento %s de %s válido (%s)", msg["document_id"], msg["user_id"], msg["s3_key"])
        sqs.delete_message(QueueUrl=queue_url, ReceiptHandle=m["ReceiptHandle"])
        borrados += 1
    return borrados


def revisar_politica(sqs, queue_url: str) -> None:
    """Con menos recepciones que intentos, un PDF iría a la DLQ y quedaría en «procesando» sin poder reintentarse:
    el worker no arranca hasta que la cola tenga la política de `make seed`."""
    attrs = sqs.get_queue_attributes(QueueUrl=queue_url, AttributeNames=["RedrivePolicy"]).get("Attributes", {})
    maximo = int(json.loads(attrs.get("RedrivePolicy") or "{}").get("maxReceiveCount", 0))
    if maximo < MAX_INTENTOS:
        raise SystemExit(f"La cola {queue_url} manda a la DLQ tras {maximo} recepciones y el worker intenta {MAX_INTENTOS} veces: corre `make seed`.")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    secreto()  # sin él no arranca: mejor aquí que en cada documento
    sqs = boto3.client("sqs")
    # El AWS Emulator no soporta direcciones virtual-hosted: con endpoint local va path-style.
    path = {"s3": {"addressing_style": "path"}} if os.environ.get("AWS_ENDPOINT_URL") else {}
    s3 = boto3.client("s3", config=Config(**path))
    url = sqs.get_queue_url(QueueName=QUEUE)["QueueUrl"]
    revisar_politica(sqs, url)
    leer_pdf = lambda key: s3.get_object(Bucket=BUCKET, Key=key)["Body"].read()  # noqa: E731

    def manejar(msg: dict) -> None:
        # Una conexión por documento: si Postgres se reinicia, el siguiente mensaje se recupera solo.
        with psycopg.connect(os.environ["APP_DATABASE_URL"], autocommit=True) as conn:
            procesar_documento(conn, msg, leer_pdf, openrouter)

    log.info("escuchando %s", url)
    while True:
        procesar(sqs, url, manejar)
