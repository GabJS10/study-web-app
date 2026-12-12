"""Procesa un documento en dos pasos: el texto (PDF → páginas → fragmentos), que lo deja listo para leer, subrayar y
buscar, y los vectores, que usa el asistente y se pagan con la clave del estudiante. Sin clave se queda en el primero.

Todo como study_app con RLS (set_config con el dueño del mensaje): si el mensaje trae otro usuario, el documento
no se ve y no se escribe nada. Solo toca documents y chunks, lee ai_keys y solo inserta en ai_calls.
"""

import logging
from collections.abc import Callable

import psycopg

from .clave import clave_cifrada, descifrar
from .embed import LOTE, ClaveRechazada, Transitorio
from .pdf import PdfSinTexto, fragmentos, idioma, idioma_principal, paginas

log = logging.getLogger("worker")
MAX_INTENTOS = 5  # igual que maxReceiveCount de la DLQ (web/scripts/seed.mts)

Embedder = Callable[[list[str], str], tuple[list[list[float]], dict]]  # (textos de un lote, clave) → (vectores, uso)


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


def _costo(conn: psycopg.Connection, msg: dict, uso: dict, error: str | None = None) -> None:
    """Registra en ai_calls lo cobrado por un lote de vectores (dentro de la transacción del llamador)."""
    conn.execute(
        "insert into ai_calls (user_id, task, provider, model, input_tokens, cost_usd, latency_ms, status, error)"
        " values (%s, 'embed_document', 'openrouter', %s, %s, %s, %s, %s, %s)",
        (msg["user_id"], uso["model"], uso["input_tokens"], uso["cost_usd"], uso["latency_ms"], "error" if error else "ok", error),
    )


def procesar_documento(conn: psycopg.Connection, msg: dict, leer_pdf: Callable[[str], bytes], embed: Embedder) -> str:
    """Devuelve 'ready', 'no_key' (listo, sin vectores), 'error' o 'skip' (no hay nada que hacer). Lanza Transitorio si
    conviene reintentar. `conn` en autocommit: cada paso abre su transacción.
    """
    with conn.transaction():
        _como(conn, msg["user_id"])
        fila = conn.execute(
            "update documents set attempts = attempts + 1 where id = %s and deleted_at is null"
            " and (status = 'processing' or (status = 'ready' and vectors = 'pending')) returning attempts, status",
            (msg["document_id"],),
        ).fetchone()
    if fila is None:
        log.info("documento %s: no existe, no es de %s o no tiene nada pendiente; se descarta", msg["document_id"], msg["user_id"])
        return "skip"
    intentos, status = fila
    if status == "processing":
        r = _texto(conn, msg, leer_pdf)
        if r != "ready":
            return r
    return _vectores(conn, msg, intentos, embed)


def _texto(conn: psycopg.Connection, msg: dict, leer_pdf: Callable[[str], bytes]) -> str:
    """Primer paso: guarda los fragmentos sin vector y deja el documento en 'ready'."""
    try:
        textos = paginas(leer_pdf(msg["s3_key"]))
        partes = fragmentos(textos)
    except PdfSinTexto as e:
        _error(conn, msg, str(e))
        return "error"
    except Exception as e:  # PDF dañado o protegido: reintentar no lo arregla
        log.exception("documento %s: error permanente", msg["document_id"])
        _error(conn, msg, f"No se pudo leer el PDF: {e}")
        return "error"

    idiomas = [idioma(t) for _, t in partes]
    try:
        with conn.transaction():
            _como(conn, msg["user_id"])
            # Bloquea el documento: otro worker con el mismo mensaje (entrega doble de SQS) espera aquí y luego no escribe.
            fila = conn.execute("select status from documents where id = %s for update", (msg["document_id"],)).fetchone()
            if fila is None or fila[0] != "processing":
                log.info("documento %s: ya lo preparó otro worker", msg["document_id"])
                return "skip"
            # Idempotente: reprocesar reemplaza los fragmentos en vez de sumar otros.
            conn.execute("delete from chunks where document_id = %s", (msg["document_id"],))
            with conn.cursor() as cur:
                cur.executemany(
                    "insert into chunks (document_id, user_id, page_number, chunk_index, content, language)"
                    " values (%s, %s, %s, %s, %s, %s::regconfig)",
                    [(msg["document_id"], msg["user_id"], pagina, i, texto, idiomas[i]) for i, (pagina, texto) in enumerate(partes)],
                )
            conn.execute(
                "update documents set status = 'ready', vectors = 'pending', progress = 0, page_count = %s, language = %s::regconfig,"
                " error_message = null, processed_at = now() where id = %s",
                (len(textos), idioma_principal(idiomas), msg["document_id"]),
            )
    except (psycopg.DataError, psycopg.IntegrityError) as e:  # datos que la base no acepta: reintentar no lo arregla
        log.exception("documento %s: no se pudieron guardar los fragmentos", msg["document_id"])
        _error(conn, msg, f"No se pudieron guardar los fragmentos: {e}")
        return "error"
    log.info("documento %s: texto listo, %d páginas, %d fragmentos", msg["document_id"], len(textos), len(partes))
    return "ready"


def _cerrar(conn: psycopg.Connection, msg: dict, vectors: str, motivo: str | None = None) -> str:
    """Termina el segundo paso (dentro de la transacción del llamador). Solo si sigue pendiente."""
    conn.execute(
        "update documents set vectors = %s, error_message = %s where id = %s and status = 'ready' and vectors = 'pending'",
        (vectors, motivo and motivo[:500], msg["document_id"]),
    )
    log.info("documento %s: vectores %s%s", msg["document_id"], vectors, f" ({motivo})" if motivo else "")
    return vectors


def _vectores(conn: psycopg.Connection, msg: dict, intentos: int, embed: Embedder) -> str:
    """Un worker a la vez por documento, también durante la llamada pagada: una segunda entrega espera aquí y luego ve lo
    que dejó la primera. El candado es de la sesión: si el worker muere, Postgres lo suelta."""
    candado = (f"vectores:{msg['document_id']}",)
    conn.execute("select pg_advisory_lock(hashtextextended(%s, 0))", candado)
    try:
        return _lotes(conn, msg, intentos, embed)
    finally:
        if not conn.closed:
            conn.execute("select pg_advisory_unlock(hashtextextended(%s, 0))", candado)


def _bloquear_clave(conn: psycopg.Connection, msg: dict) -> None:
    """El candado de web/lib/ai-key.ts al guardar una clave: no queda un «sin clave» o «rechazada» que nadie retome."""
    conn.execute("select pg_advisory_xact_lock(hashtext(%s))", (f"ai-key:{msg['user_id']}",))


def _cambio_la_clave(conn: psycopg.Connection, msg: dict, usada: bytes | None) -> bool:
    """Si se guardó o borró la clave desde que se leyó `usada`. Guardar la misma cuenta: pudo recargar saldo."""
    _bloquear_clave(conn, msg)
    return clave_cifrada(conn, msg["user_id"]) != usada


def _lotes(conn: psycopg.Connection, msg: dict, intentos: int, embed: Embedder) -> str:
    """Segundo paso: pide los vectores que falten y guarda cada lote con su costo. Un reintento sigue donde quedó."""
    while True:
        cifrada = None
        try:
            with conn.transaction():
                _como(conn, msg["user_id"])
                _bloquear_clave(conn, msg)
                vivo = conn.execute(
                    "select 1 from documents where id = %s and deleted_at is null and status = 'ready' and vectors = 'pending'",
                    (msg["document_id"],),
                ).fetchone()
                if vivo is None:
                    return "skip"
                lote = conn.execute(
                    "select id, content from chunks where document_id = %s and embedding is null order by chunk_index limit %s",
                    (msg["document_id"], LOTE),
                ).fetchall()
                if not lote:
                    return _cerrar(conn, msg, "ready")
                cifrada = clave_cifrada(conn, msg["user_id"])  # en cada lote: la vigente, o ninguna si la borró
                if cifrada is None:
                    return _cerrar(conn, msg, "no_key")
                clave = descifrar(msg["user_id"], cifrada)
            vectores, uso = embed([texto for _, texto in lote], clave)
            with conn.transaction():  # aparte: el lote ya se cobró, aunque no se puedan guardar sus vectores
                _como(conn, msg["user_id"])
                _costo(conn, msg, uso)
            with conn.transaction():
                _como(conn, msg["user_id"])
                with conn.cursor() as cur:
                    cur.executemany(
                        "update chunks set embedding = %s::halfvec where id = %s",
                        [(_vector(v), chunk_id) for (chunk_id, _), v in zip(lote, vectores, strict=True)],
                    )
                conn.execute(
                    "update documents set progress = (select count(embedding) * 100 / greatest(count(*), 1) from chunks where document_id = %s)"
                    " where id = %s",
                    (msg["document_id"], msg["document_id"]),
                )
        except psycopg.OperationalError:
            raise  # se cayó la base: el mensaje vuelve a la cola
        except Exception as e:
            if not isinstance(e, (Transitorio, ClaveRechazada)):
                log.exception("documento %s: error permanente en los vectores", msg["document_id"])
            definitivo = not isinstance(e, Transitorio) or intentos >= MAX_INTENTOS
            motivo = str(e) if isinstance(e, ClaveRechazada) else f"No se pudo preparar para el asistente: {e}"
            with conn.transaction():
                _como(conn, msg["user_id"])
                uso = getattr(e, "uso", None)
                if uso and uso["cost_usd"] > 0:  # el lote se cobró aunque no sirva
                    _costo(conn, msg, uso, str(e)[:500])
                if isinstance(e, ClaveRechazada) and _cambio_la_clave(conn, msg, cifrada):
                    continue  # la volvió a guardar mientras se esperaba la respuesta: se sigue con ella
                if definitivo:
                    return _cerrar(conn, msg, "error", motivo)
            raise
