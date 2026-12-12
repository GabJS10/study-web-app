"""Procesamiento contra la base de pruebas (la crea `make test`), como study_app con RLS. Sin S3 ni OpenRouter."""

import os
import secrets
import threading
import time
import uuid

import psycopg
import pytest

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from worker.clave import clave_cifrada, descifrar, secreto
from worker.embed import LOTE, ClaveRechazada, Transitorio
from worker.proceso import MAX_INTENTOS, procesar_documento

from .pdfs import con_texto, en_blanco

os.environ.setdefault("AI_KEYS_SECRET", "0" * 64)
CLAVE = "sk-or-v1-clave-de-prueba"

DB = os.environ.get("TEST_DB", "study_test")
OWNER = f"postgres://study_owner:{os.environ.get('POSTGRES_PASSWORD', '')}@127.0.0.1:5433/{DB}"
APP = f"postgres://study_app:{os.environ.get('APP_DB_PASSWORD', '')}@127.0.0.1:5433/{DB}"

try:
    psycopg.connect(OWNER, connect_timeout=2).close()
except psycopg.OperationalError:
    pytest.skip(f"sin base de pruebas {DB} (correr con `make test`)", allow_module_level=True)


def falso(textos, clave):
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


def poner_clave(owner, user, clave=CLAVE):
    """Como web/lib/ai-key.ts: nonce + cifrado + etiqueta, con el user_id autenticado."""
    nonce = secrets.token_bytes(12)
    datos = nonce + AESGCM(secreto()).encrypt(nonce, clave.encode(), user.encode())
    owner.execute(
        "insert into ai_keys (user_id, encrypted, last4) values (%s, %s, 'ueba') on conflict (user_id) do update set encrypted = excluded.encrypted",
        (user, datos),
    )


def documento(owner, status="processing", clave=True) -> dict:
    """Usuario (con su clave), materia y documento recién creados (como dueño de la base, sin RLS)."""
    user, subject, doc = f"u-{uuid.uuid4()}", uuid.uuid4(), uuid.uuid4()
    owner.execute(
        'insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values (%s, %s, %s, false, now(), now())',
        (user, "Prueba", f"{user}@test.local"),
    )
    if clave:
        poner_clave(owner, user)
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


def vectores(owner, doc_id):
    return owner.execute("select status, vectors, error_message, progress, attempts from documents where id = %s", (doc_id,)).fetchone()


def faltan(owner, doc_id):
    return owner.execute("select count(*) from chunks where document_id = %s and embedding is null", (doc_id,)).fetchone()[0]


def con_fragmentos(owner, n, **k):
    """Documento listo con n fragmentos sin vector (el primer paso ya hecho)."""
    msg = documento(owner, status="ready", **k)
    for i in range(n):
        owner.execute(
            "insert into chunks (document_id, user_id, page_number, chunk_index, content) values (%s, %s, 1, %s, %s)",
            (msg["document_id"], msg["user_id"], i, f"fragmento {i}"),
        )
    return msg


def test_descifra_una_clave_cifrada_en_node(monkeypatch):
    """Generada con cifrar() de web/lib/ai-key.ts y AI_KEYS_SECRET = 0f × 32."""
    monkeypatch.setenv("AI_KEYS_SECRET", "0f" * 32)
    datos = bytes.fromhex("0fc60012da4328a399ed9e301310a5ed14d63b32bb5cdb4b685d04ee7881f5b3e7124337596422a39ba9d4898c92153b7fc25fbd")
    assert descifrar("usuario-ñ", datos) == CLAVE
    with pytest.raises(ClaveRechazada):
        descifrar("otro", datos)


def test_sin_el_secreto_el_worker_no_arranca(monkeypatch):
    for malo in ("", "corto"):
        monkeypatch.setenv("AI_KEYS_SECRET", malo)
        with pytest.raises(SystemExit, match="AI_KEYS_SECRET"):
            secreto()


def test_rls_un_usuario_no_lee_la_clave_de_otro(owner, app):
    a, b = documento(owner)["user_id"], documento(owner, clave=False)["user_id"]
    with app.transaction():
        app.execute("select set_config('app.user_id', %s, true)", (b,))
        assert clave_cifrada(app, a) is None


def test_sin_clave_queda_listo_para_leer_y_al_ponerla_se_completan_los_mismos_fragmentos(owner, app, monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "la-del-servidor")
    msg = documento(owner, clave=False)
    assert procesar_documento(app, msg, lambda key: PDF, lambda *a: pytest.fail("sin clave no se llama a nadie")) == "no_key"
    assert vectores(owner, msg["document_id"])[:2] == ("ready", "no_key")
    assert estado(owner, msg["document_id"])[1] == 2 and faltan(owner, msg["document_id"]) == 2
    ids = lambda: owner.execute("select id from chunks where document_id = %s order by chunk_index", (msg["document_id"],)).fetchall()  # noqa: E731
    antes = ids()

    poner_clave(owner, msg["user_id"])
    owner.execute("update documents set vectors = 'pending' where id = %s", (msg["document_id"],))
    claves = []

    def embed(textos, clave):
        claves.append(clave)
        return falso(textos, clave)

    assert procesar_documento(app, msg, lambda key: pytest.fail("no se vuelve a leer el PDF"), embed) == "ready"
    assert claves == [CLAVE]
    assert vectores(owner, msg["document_id"])[:4] == ("ready", "ready", None, 100)
    assert ids() == antes and faltan(owner, msg["document_id"]) == 0


def test_si_falla_un_lote_el_reintento_no_vuelve_a_pagar_los_anteriores(owner, app):
    msg = con_fragmentos(owner, LOTE * 2 + 1)
    pedidos, avance = [], []

    def a_medias(textos, clave):
        avance.append(vectores(owner, msg["document_id"])[3])
        if len(pedidos) == 2:
            raise Transitorio("OpenRouter respondió 503")
        pedidos.append(len(textos))
        return falso(textos, clave)

    with pytest.raises(Transitorio):
        procesar_documento(app, msg, None, a_medias)
    assert pedidos == [LOTE, LOTE] and avance == [0, 49, 98]
    assert vectores(owner, msg["document_id"])[:2] == ("ready", "pending") and faltan(owner, msg["document_id"]) == 1

    assert procesar_documento(app, msg, None, lambda t, c: (pedidos.append(len(t)), falso(t, c))[1]) == "ready"
    assert pedidos == [LOTE, LOTE, 1]
    assert owner.execute("select count(*) from ai_calls where user_id = %s and status = 'ok'", (msg["user_id"],)).fetchone()[0] == 3


def test_clave_rechazada_queda_listo_con_el_motivo_y_sin_reintentar(owner, app):
    msg = con_fragmentos(owner, 1)

    def rechazada(textos, clave):
        raise ClaveRechazada("Tu clave de OpenRouter no tiene saldo")

    assert procesar_documento(app, msg, None, rechazada) == "error"
    assert vectores(owner, msg["document_id"])[:3] == ("ready", "error", "Tu clave de OpenRouter no tiene saldo")


def test_una_clave_que_no_se_puede_descifrar_lo_dice(owner, app):
    msg = con_fragmentos(owner, 1)
    owner.execute("update ai_keys set encrypted = %s where user_id = %s", (b"x" * 40, msg["user_id"]))
    assert procesar_documento(app, msg, None, falso) == "error"
    assert "Vuelve a ponerla" in vectores(owner, msg["document_id"])[2]


def test_si_borra_el_pdf_o_la_clave_a_mitad_deja_de_pagar(owner, app):
    for cambio, final in (("update documents set deleted_at = now() where user_id = %s", "skip"), ("delete from ai_keys where user_id = %s", "no_key")):
        msg = con_fragmentos(owner, LOTE + 1)
        pedidos = []

        def embed(textos, clave):
            pedidos.append(len(textos))
            owner.execute(cambio, (msg["user_id"],))
            return falso(textos, clave)

        assert procesar_documento(app, msg, None, embed) == final
        assert pedidos == [LOTE]


def test_fallo_transitorio_reintenta_y_al_ultimo_queda_listo_sin_asistente(owner, app):
    msg = documento(owner)

    def caido(textos, clave):
        raise Transitorio("OpenRouter respondió 503")

    for _ in range(MAX_INTENTOS - 1):
        with pytest.raises(Transitorio):
            procesar_documento(app, msg, lambda key: PDF, caido)
        assert vectores(owner, msg["document_id"])[:2] == ("ready", "pending")
    assert procesar_documento(app, msg, lambda key: PDF, caido) == "error"
    status, vec, error, _, intentos = vectores(owner, msg["document_id"])
    assert (status, vec, intentos) == ("ready", "error", MAX_INTENTOS) and "503" in error


@pytest.mark.parametrize("nueva", ["sk-or-v1-la-nueva", CLAVE])  # otra, o la misma tras recargar saldo
def test_si_guarda_la_clave_mientras_se_rechaza_la_anterior_sigue_con_ella(owner, app, nueva):
    msg = con_fragmentos(owner, 1)
    claves = []

    def embed(textos, clave):
        claves.append(clave)
        if len(claves) == 1:
            poner_clave(owner, msg["user_id"], nueva)
            raise ClaveRechazada("OpenRouter no acepta tu clave")
        return falso(textos, clave)

    assert procesar_documento(app, msg, None, embed) == "ready"
    assert claves == [CLAVE, nueva]
    assert vectores(owner, msg["document_id"])[:3] == ("ready", "ready", None)


def test_si_no_se_pueden_guardar_los_vectores_el_costo_queda(owner, app):
    msg = con_fragmentos(owner, 1)

    def mala_dimension(textos, clave):
        return [[0.1] * 3], falso(textos, clave)[1]

    assert procesar_documento(app, msg, None, mala_dimension) == "error"
    assert owner.execute("select count(*), sum(cost_usd) > 0 from ai_calls where user_id = %s", (msg["user_id"],)).fetchone() == (1, True)


def test_dos_entregas_a_la_vez_pagan_cada_lote_una_vez(owner):
    """La segunda llega mientras la primera espera a OpenRouter."""
    msg = con_fragmentos(owner, LOTE + 1)
    pagando, sigue, pedidos, resultados = threading.Event(), threading.Event(), [], []

    def embed(textos, clave):
        pedidos.append(len(textos))
        pagando.set()
        assert sigue.wait(10)
        return falso(textos, clave)

    def correr():
        with psycopg.connect(APP, autocommit=True) as c:
            resultados.append(procesar_documento(c, msg, None, embed))

    hilos = [threading.Thread(target=correr) for _ in range(2)]
    hilos[0].start()
    assert pagando.wait(10)
    hilos[1].start()
    for _ in range(100):  # hasta que la segunda esté esperando el candado
        if owner.execute("select count(*) from pg_locks where locktype = 'advisory' and not granted").fetchone()[0]:
            break
        time.sleep(0.05)
    else:
        sigue.set()
        pytest.fail("la segunda entrega no esperó")
    sigue.set()
    for h in hilos:
        h.join(10)
    assert sorted(resultados) == ["ready", "skip"] and pedidos == [LOTE, 1]
