"""Procesamiento contra la base de pruebas (la crea `make test`), como study_app con RLS. Sin S3 ni OpenRouter."""

import os
import uuid

import psycopg
import pytest

from worker.embed import Transitorio
from worker.proceso import MAX_INTENTOS, procesar_documento

from .pdfs import con_texto, en_blanco

DB = os.environ.get("TEST_DB", "study_test")
OWNER = f"postgres://study_owner:{os.environ.get('POSTGRES_PASSWORD', '')}@127.0.0.1:5433/{DB}"
APP = f"postgres://study_app:{os.environ.get('APP_DB_PASSWORD', '')}@127.0.0.1:5433/{DB}"

try:
    psycopg.connect(OWNER, connect_timeout=2).close()
except psycopg.OperationalError:
    pytest.skip(f"sin base de pruebas {DB} (correr con `make test`)", allow_module_level=True)


def falso(textos, avance):
    """Embedder determinista: sin red, con el uso que registraría OpenRouter."""
    return [[(len(t) % 7 + 1) / 10] * 1024 for t in textos], {"input_tokens": 3 * len(textos), "cost_usd": 0.000001, "latency_ms": 5, "model": "baai/bge-m3"}


@pytest.fixture
def owner():
    with psycopg.connect(OWNER, autocommit=True) as c:
        yield c


@pytest.fixture
def app():
    with psycopg.connect(APP, autocommit=True) as c:
        yield c


def documento(owner, status="processing") -> dict:
    """Usuario, materia y documento recién creados (como dueño de la base, sin RLS)."""
    user, subject, doc = f"u-{uuid.uuid4()}", uuid.uuid4(), uuid.uuid4()
    owner.execute(
        'insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values (%s, %s, %s, false, now(), now())',
        (user, "Prueba", f"{user}@test.local"),
    )
    owner.execute("insert into subjects (id, user_id, name, position) values (%s, %s, 'Costos', 'a0')", (subject, user))
    key = f"pdfs/{user}/{doc}.pdf"
    owner.execute(
        "insert into documents (id, user_id, subject_id, title, file_name, s3_key, bytes, status) values (%s, %s, %s, 'Cap', 'c.pdf', %s, 10, %s)",
        (doc, user, subject, key, status),
    )
    return {"document_id": str(doc), "user_id": user, "s3_key": key}


def estado(owner, doc_id):
    return owner.execute(
        "select status, page_count, error_message, attempts, processed_at is not null, language::text from documents where id = %s", (doc_id,)
    ).fetchone()


def chunks(owner, doc_id):
    return owner.execute("select page_number, chunk_index from chunks where document_id = %s order by chunk_index", (doc_id,)).fetchall()


PDF = con_texto(["El punto de equilibrio es el nivel de ventas en el que la empresa no gana ni pierde", "Los costos fijos no cambian con el volumen"])


def test_deja_el_documento_listo_con_fragmentos_y_registra_el_costo(owner, app):
    msg = documento(owner)
    assert procesar_documento(app, msg, lambda key: PDF, falso) == "ready"
    assert estado(owner, msg["document_id"])[:2] == ("ready", 2)
    assert estado(owner, msg["document_id"])[4:] == (True, "spanish")
    assert chunks(owner, msg["document_id"]) == [(1, 0), (2, 1)]
    call = owner.execute("select task, model, input_tokens, cost_usd > 0 from ai_calls where user_id = %s", (msg["user_id"],)).fetchone()
    assert call == ("embed_document", "baai/bge-m3", 6, True)


def test_reprocesar_no_duplica_fragmentos(owner, app):
    msg = documento(owner)
    procesar_documento(app, msg, lambda key: PDF, falso)
    owner.execute("update documents set status = 'processing' where id = %s", (msg["document_id"],))
    assert procesar_documento(app, msg, lambda key: PDF, falso) == "ready"
    assert len(chunks(owner, msg["document_id"])) == 2


def test_pdf_sin_texto_queda_en_error_con_mensaje(owner, app):
    msg = documento(owner)
    assert procesar_documento(app, msg, lambda key: en_blanco(), falso) == "error"
    status, _, error, *_ = estado(owner, msg["document_id"])
    assert status == "error" and "escaneado" in error
    assert chunks(owner, msg["document_id"]) == []


def test_mensaje_con_otro_usuario_no_escribe_nada(owner, app):
    msg = documento(owner)
    ajeno = {**msg, "user_id": documento(owner)["user_id"]}  # otro usuario que sí existe
    assert procesar_documento(app, ajeno, lambda key: PDF, falso) == "skip"
    assert estado(owner, msg["document_id"])[0] == "processing" and estado(owner, msg["document_id"])[3] == 0
    assert chunks(owner, msg["document_id"]) == []


def test_documento_que_no_esta_procesando_se_descarta(owner, app):
    msg = documento(owner, status="uploading")
    assert procesar_documento(app, msg, lambda key: PDF, falso) == "skip"


def test_fallo_transitorio_reintenta_y_al_ultimo_queda_en_error(owner, app):
    msg = documento(owner)

    def caido(textos, avance):
        raise Transitorio("OpenRouter respondió 503")

    for _ in range(MAX_INTENTOS - 1):
        with pytest.raises(Transitorio):
            procesar_documento(app, msg, lambda key: PDF, caido)
        assert estado(owner, msg["document_id"])[0] == "processing"
    assert procesar_documento(app, msg, lambda key: PDF, caido) == "error"
    status, _, error, intentos, *_ = estado(owner, msg["document_id"])
    assert (status, intentos) == ("error", MAX_INTENTOS) and f"{MAX_INTENTOS} intentos" in error


def test_guarda_el_avance_por_lote_y_un_intento_nuevo_empieza_en_cero(owner, app):
    msg = documento(owner)
    progreso = lambda: owner.execute("select progress from documents where id = %s", (msg["document_id"],)).fetchone()[0]  # noqa: E731
    vistos = []

    def a_medias(textos, avance):
        vistos.append(progreso())
        avance(1, 3)
        vistos.append(progreso())
        raise Transitorio("OpenRouter respondió 503")

    for _ in range(2):
        with pytest.raises(Transitorio):
            procesar_documento(app, msg, lambda key: PDF, a_medias)
    assert vistos == [0, 33, 0, 33]


def test_si_no_se_puede_guardar_el_avance_el_documento_igual_queda_listo(owner, app):
    msg = documento(owner)

    def embed(textos, avance):
        avance(2, 1)  # 200 %: la base lo rechaza
        return falso(textos, avance)

    assert procesar_documento(app, msg, lambda key: PDF, embed) == "ready"
