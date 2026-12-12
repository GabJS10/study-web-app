"""Procesa un documento: PDF → páginas → fragmentos → vectores → chunks, y deja el documento listo o con error.

Todo como study_app con RLS (set_config con el dueño del mensaje): si el mensaje trae otro usuario, el documento
no se ve y no se escribe nada. Solo toca documents y chunks, y solo inserta en ai_calls.
"""

import logging
from collections.abc import Callable

import psycopg

from .embed import Transitorio
from .pdf import PdfSinTexto, fragmentos, idioma, idioma_principal, paginas

log = logging.getLogger("worker")
MAX_INTENTOS = 5  # igual que maxReceiveCount de la DLQ (web/scripts/seed.mts)

Embedder = Callable[[list[str], Callable[[int, int], None]], tuple[list[list[float]], dict]]


def _como(conn: psycopg.Connection, user_id: str) -> None:
    conn.execute("select set_config('app.user_id', %s, true)", (user_id,))


def _vector(v: list[float]) -> str:
    return "[" + ",".join(f"{x:.6g}" for x in v) + "]"


def _error(conn: psycopg.Connection, msg: dict, texto: str) -> None:
    with conn.transaction():
        _como(conn, msg["user_id"])
        conn.execute(
            # Solo si sigue procesando: no pisa un 'ready' que otro worker confirmó mientras tanto.
            "update documents set status = 'error', error_message = %s where id = %s and status = 'processing'",
            (texto[:500], msg["document_id"]),
        )


def _avance(conn: psycopg.Connection, msg: dict, hechos: int, total: int) -> None:
    """Guarda el % para la barra de Documentos. Solo informa: si falla, el documento se sigue procesando."""
    try:
        with conn.transaction():
            _como(conn, msg["user_id"])
            conn.execute("update documents set progress = %s where id = %s and status = 'processing'", (hechos * 100 // total, msg["document_id"]))
    except psycopg.Error as e:
        log.warning("documento %s: no se guardó el avance: %s", msg["document_id"], e)


def _costo(conn: psycopg.Connection, msg: dict, uso: dict, error: str | None = None) -> None:
    """Registra en ai_calls lo cobrado por los vectores (dentro de la transacción del llamador)."""
    conn.execute(
        "insert into ai_calls (user_id, task, provider, model, input_tokens, cost_usd, latency_ms, status, error)"
        " values (%s, 'embed_document', 'openrouter', %s, %s, %s, %s, %s, %s)",
        (msg["user_id"], uso["model"], uso["input_tokens"], uso["cost_usd"], uso["latency_ms"], "error" if error else "ok", error),
    )


def _costo_parcial(conn: psycopg.Connection, msg: dict, e: Exception) -> None:
    """Si el embedder falló después de cobrar algunos lotes, registra ese costo (adjunto a la excepción como `uso`)."""
    uso = getattr(e, "uso", None)
    if uso and uso["cost_usd"] > 0:
        with conn.transaction():
            _como(conn, msg["user_id"])
            _costo(conn, msg, uso, str(e)[:500])


def procesar_documento(conn: psycopg.Connection, msg: dict, leer_pdf: Callable[[str], bytes], embed: Embedder) -> str:
    """Devuelve 'ready', 'error' o 'skip' (no hay nada que hacer). Lanza Transitorio si conviene reintentar.

    `conn` en autocommit: cada paso abre su transacción.
    """
    with conn.transaction():
        _como(conn, msg["user_id"])
        fila = conn.execute(
            "update documents set attempts = attempts + 1, progress = 0 where id = %s and status = 'processing' and deleted_at is null"
            " returning attempts",
            (msg["document_id"],),
        ).fetchone()
    if fila is None:
        log.info("documento %s: no existe, no es de %s o no está procesando; se descarta", msg["document_id"], msg["user_id"])
        return "skip"
    intentos = fila[0]

    try:
        textos = paginas(leer_pdf(msg["s3_key"]))
        partes = fragmentos(textos)
        vectores, uso = embed([t for _, t in partes], lambda hechos, total: _avance(conn, msg, hechos, total))
    except PdfSinTexto as e:
        _error(conn, msg, str(e))
        return "error"
    except Transitorio as e:
        _costo_parcial(conn, msg, e)
        if intentos >= MAX_INTENTOS:
            _error(conn, msg, f"No se pudo procesar tras {MAX_INTENTOS} intentos: {e}")
            return "error"
        raise
    except Exception as e:  # PDF dañado o protegido, respuesta inválida: reintentar no lo arregla
        log.exception("documento %s: error permanente", msg["document_id"])
        _costo_parcial(conn, msg, e)
        _error(conn, msg, f"No se pudo leer el PDF: {e}")
        return "error"

    idiomas = [idioma(t) for _, t in partes]
    try:
        with conn.transaction():
            _como(conn, msg["user_id"])
            # Bloquea el documento: otro worker con el mismo mensaje (entrega doble de SQS) espera aquí y luego no escribe.
            fila = conn.execute("select status from documents where id = %s for update", (msg["document_id"],)).fetchone()
            _costo(conn, msg, uso)
            if fila is None or fila[0] != "processing":
                log.info("documento %s: ya lo terminó otro worker; solo se registra el costo", msg["document_id"])
                return "skip"
            # Idempotente: reprocesar reemplaza los fragmentos en vez de sumar otros.
            conn.execute("delete from chunks where document_id = %s", (msg["document_id"],))
            with conn.cursor() as cur:
                cur.executemany(
                    "insert into chunks (document_id, user_id, page_number, chunk_index, content, language, embedding)"
                    " values (%s, %s, %s, %s, %s, %s::regconfig, %s::halfvec)",
                    [
                        (msg["document_id"], msg["user_id"], pagina, i, texto, idiomas[i], _vector(vectores[i]))
                        for i, (pagina, texto) in enumerate(partes)
                    ],
                )
            conn.execute(
                "update documents set status = 'ready', page_count = %s, language = %s::regconfig, error_message = null,"
                " processed_at = now() where id = %s",
                (len(textos), idioma_principal(idiomas), msg["document_id"]),
            )
    except (psycopg.DataError, psycopg.IntegrityError) as e:  # datos que la base no acepta: reintentar no lo arregla
        log.exception("documento %s: no se pudieron guardar los fragmentos", msg["document_id"])
        with conn.transaction():
            _como(conn, msg["user_id"])
            _costo(conn, msg, uso)  # los vectores ya se pagaron
        _error(conn, msg, f"No se pudieron guardar los fragmentos: {e}")
        return "error"
    log.info("documento %s listo: %d páginas, %d fragmentos, $%.6f", msg["document_id"], len(textos), len(partes), uso["cost_usd"])
    return "ready"
