"""Fallos aceptados de la revisión adversarial de las fases 3 y 4 (R7 y R8) en el worker.
Cada prueba FALLA hoy a propósito: documenta el bug hasta que se arregle."""

from unittest import mock

import worker.proceso as P
from worker.proceso import procesar_documento

from .test_proceso import app, documento, estado, falso, owner  # noqa: F401


def test_r7_2_r8_1_texto_con_nul_termina_listo_o_en_error_y_registra_el_costo(owner, app):  # noqa: F811
    """pypdf puede extraer \\x00; Postgres no lo guarda. Hoy: excepción, el documento queda en 'processing' y el costo se pierde."""
    msg = documento(owner)
    with mock.patch.object(P, "paginas", lambda _b: ["hola\x00mundo " * 20]):
        try:
            procesar_documento(app, msg, lambda _k: b"", falso)
        except Exception:
            pass
    assert estado(owner, msg["document_id"])[0] in ("ready", "error")
    n = owner.execute("select count(*) from ai_calls where user_id = %s and task = 'embed_document'", (msg["user_id"],)).fetchone()[0]
    assert n == 1
