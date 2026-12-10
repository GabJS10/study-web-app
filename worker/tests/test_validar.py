import json

import pytest

from worker import validar

OK = {"document_id": "0193f0aa-0000-7000-8000-000000000001", "user_id": "u1", "s3_key": "pdfs/u1/0193f0aa-0000-7000-8000-000000000001.pdf"}


def test_mensaje_valido():
    assert validar(json.dumps(OK)) == OK


@pytest.mark.parametrize(
    "body",
    [
        "no es json",
        "[]",
        json.dumps({k: v for k, v in OK.items() if k != "s3_key"}),
        json.dumps({**OK, "document_id": "no-es-uuid"}),
        json.dumps({**OK, "user_id": ""}),
        json.dumps({**OK, "s3_key": "otra/ruta.pdf"}),
    ],
)
def test_mensaje_invalido(body):
    with pytest.raises(ValueError):
        validar(body)


def test_espera_escalonada_entre_reintentos():
    from worker import espera_reintento

    assert [espera_reintento(n) for n in (0, 1, 2, 3, 4, 9)] == [30, 30, 120, 300, 300, 300]


def test_un_transitorio_vuelve_a_la_cola_con_la_espera_de_su_recepcion():
    from worker import procesar
    from worker.embed import Transitorio

    body = json.dumps(OK)
    visibilidad = []

    class Sqs:
        def receive_message(self, **kw):
            assert "ApproximateReceiveCount" in kw["AttributeNames"]
            return {"Messages": [{"MessageId": "m", "ReceiptHandle": "r", "Body": body, "Attributes": {"ApproximateReceiveCount": "2"}}]}

        def change_message_visibility(self, **kw):
            visibilidad.append(kw["VisibilityTimeout"])

        def delete_message(self, **kw):
            raise AssertionError("no debía borrarse")

    def manejar(msg):
        raise Transitorio("OpenRouter respondió 429")

    assert procesar(Sqs(), "q", manejar) == 0
    assert visibilidad == [300, 120]  # la de procesar y luego la del segundo intento


@pytest.mark.parametrize("politica", [None, json.dumps({"maxReceiveCount": "3"})])
def test_no_arranca_si_la_dlq_corta_antes_que_los_intentos(politica):
    from worker import revisar_politica

    class Sqs:
        def get_queue_attributes(self, **kw):
            return {"Attributes": {"RedrivePolicy": politica} if politica else {}}

    with pytest.raises(SystemExit, match="make seed"):
        revisar_politica(Sqs(), "q")


def test_arranca_con_la_politica_de_seed():
    from worker import revisar_politica
    from worker.proceso import MAX_INTENTOS

    class Sqs:
        def get_queue_attributes(self, **kw):
            return {"Attributes": {"RedrivePolicy": json.dumps({"maxReceiveCount": str(MAX_INTENTOS)})}}

    revisar_politica(Sqs(), "q")
