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
