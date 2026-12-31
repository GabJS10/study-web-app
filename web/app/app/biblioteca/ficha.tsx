"use client";

// La ficha de un libro: sus datos, que se guardan al salir de cada campo, sus Salas, sus cuadernos y el estado de su PDF.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { v7 } from "uuid";
import { api, LIBRARY_CHANGED, notifyPagesChanged, PAGES_CHANGED } from "@/lib/api-client";
import type { Document, Id, PageSummary, Reading, ReadingStatus, Subject, UpdateReading } from "@/lib/api-types";
import { buildTree, positionAtEnd } from "@/lib/tree";
import { avance, cambiarLibro, cambiarSala, porPosicion } from "./datos";
import { Aviso, PAGINA, PRIMARIO } from "./estante";
import { aLaPapelera, PaginaActual } from "./menu-libro";
import { Avance, ESTRELLA, Portada } from "./portada";

const CONSULTA_MS = 3000; // 00.2: la app consulta cada 3 s mientras hay algo procesando
const ESTADOS: [ReadingStatus, string][] = [
  ["to_read", "Sin empezar"],
  ["reading", "Leyendo"],
  ["done", "Terminado"],
];
const CONTROL = "h-8 rounded-control border border-line bg-app px-2 text-ink";
const BOTON = "h-8 rounded-control px-3 text-ink-2 hover:bg-(--velo) hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";

type Datos = { libro: Reading; salas: Subject[]; cuadernos: PageSummary[]; doc: Document | null };

export function Ficha({ id }: { id: Id }) {
  const router = useRouter();
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState("");
  const [noGuardado, setNoGuardado] = useState("");
  const porGuardar = useRef<UpdateReading>({}); // lo último pedido de cada campo, hasta que el servidor lo confirme
  const turno = useRef(0); // solo vale la respuesta más nueva
  const cargar = useCallback(async () => {
    const n = ++turno.current;
    try {
      const libro = await api.getReading(id);
      const [salas, paginas, doc] = await Promise.all([api.listSubjects(), api.listAllPages(), libro.document_id ? api.getDocument(libro.document_id) : null]);
      if (n !== turno.current) return;
      setDatos({ libro, salas: porPosicion(salas.items), cuadernos: paginas.items.filter((p) => p.reading_id === id), doc });
      setError("");
    } catch (e) {
      if (n === turno.current) setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
    cargar();
    const avisos = [LIBRARY_CHANGED, PAGES_CHANGED];
    avisos.forEach((a) => window.addEventListener(a, cargar));
    return () => avisos.forEach((a) => window.removeEventListener(a, cargar));
  }, [cargar]);
  const d = datos?.doc;
  const pendiente = !!d && (d.status === "processing" || (d.status === "ready" && d.vectors === "pending"));
  useEffect(() => {
    if (!pendiente) return;
    // La siguiente espera a que termine la actual: con una red lenta, cada consulta descartaría a la anterior.
    let t: ReturnType<typeof setTimeout> | undefined;
    let sigue = true;
    const programar = () => {
      if (sigue) t = setTimeout(() => cargar().then(programar), CONSULTA_MS);
    };
    programar();
    return () => {
      sigue = false;
      clearTimeout(t);
    };
  }, [pendiente, cargar]);

  if (!datos)
    return (
      <section className={PAGINA}>
        <Aviso error={error} onReintentar={cargar} />
        {error ? (
          <Link href="/app/libros" className="text-accent-ink underline">
            Ver todos los libros
          </Link>
        ) : (
          <p className="text-muted">Cargando…</p>
        )}
      </section>
    );

  const { libro, salas, doc } = datos;
  const cuadernos = buildTree(datos.cuadernos).map((n) => n.page);
  const falla = (e: Error) => setError(e.message);
  const guardar = <K extends keyof UpdateReading & keyof Reading>(campo: K, valor: UpdateReading[K]) => {
    const pedidos = porGuardar.current;
    if (!(campo in pedidos) && valor === libro[campo]) return;
    pedidos[campo] = valor;
    cambiarLibro(id, { [campo]: valor }).then(
      () => {
        if (pedidos[campo] === valor) delete pedidos[campo];
        if (!Object.keys(pedidos).length) setNoGuardado("");
      },
      (e: Error) => pedidos[campo] === valor && setNoGuardado(`No se guardó el cambio. ${e.message}`),
    );
  };
  const reintentarGuardado = () => (Object.keys(porGuardar.current) as (keyof UpdateReading & keyof Reading)[]).forEach((k) => guardar(k, porGuardar.current[k]));
  const valor = avance(libro);
  const nuevoCuaderno = async () => {
    try {
      const p = await api.createPage({ id: v7(), subject_id: null, reading_id: id, parent_page_id: null, position: positionAtEnd(cuadernos) });
      notifyPagesChanged();
      router.push(`/app/p/${p.id}`);
    } catch (e) {
      falla(e as Error);
    }
  };

  return (
    <section aria-label={libro.title} className={PAGINA}>
      <Aviso error={error} onReintentar={cargar} />
      <Aviso error={noGuardado} onReintentar={reintentarGuardado} />
      <div style={{ "--tinte": libro.cover_color ?? "var(--accent)" } as React.CSSProperties} className="flex flex-wrap items-start gap-8 rounded-sheet bg-tinte p-8 max-md:gap-5 max-md:p-5">
        <Portada libro={libro} className="w-52 max-md:w-32" />
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-2">
          <h1 className="sr-only">{libro.title}</h1>
          <Texto etiqueta="Título" valor={libro.title} obligatorio onGuardar={(title) => guardar("title", title)} className="font-display text-[44px] leading-[1.1] font-semibold max-md:text-3xl" />
          <Texto etiqueta="Autor" valor={libro.author ?? ""} vacio="Añadir autor" onGuardar={(author) => guardar("author", author || null)} className="text-base text-ink-2" />
          {valor !== null && (
            <div className="mt-3 flex max-w-md flex-col gap-2">
              <Avance valor={valor} />
              {libro.document_id && (
                <p className="cifra text-ink-2">
                  Página {libro.pages_read} de {libro.total_pages}
                </p>
              )}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {!libro.document_id ? (
              <PaginaActual key={libro.pages_read} libro={libro} onError={setError} />
            ) : (
              doc?.status === "ready" && (
                <Link href={`/app/d/${doc.id}`} className={PRIMARIO}>
                  {libro.pages_read ? "Seguir leyendo" : "Empezar a leer"}
                </Link>
              )
            )}
            <button type="button" aria-pressed={libro.favorite} onClick={() => guardar("favorite", !libro.favorite)} className={`${BOTON} flex items-center gap-2`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill={libro.favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true" className={libro.favorite ? "text-accent" : ""}>
                <path d={ESTRELLA} />
              </svg>
              Favorito
            </button>
            <button type="button" className={BOTON} onClick={() => aLaPapelera(libro).then((si) => si && router.push("/app/libros"), falla)}>
              Mandar a la papelera
            </button>
          </div>
          {doc && <EstadoPdf doc={doc} hacer={(p) => void p.then(cargar, falla)} />}
        </div>
      </div>

      <div className="grid gap-x-12 gap-y-8 md:grid-cols-2">
        <div className="flex flex-col gap-8">
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            <label className="flex flex-col gap-1 text-ink-2">
              Estado
              <select value={libro.status} onChange={(e) => guardar("status", e.target.value as ReadingStatus)} className={CONTROL}>
                {ESTADOS.map(([k, texto]) => (
                  <option key={k} value={k}>
                    {texto}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-ink-2">
              Terminarlo antes del
              {/* Al salir del campo: escribiendo la fecha a mano, cada cifra da una fecha distinta. */}
              <input
                key={libro.target_date}
                type="date"
                defaultValue={libro.target_date ?? ""}
                onBlur={(e) => e.target.validity.valid && guardar("target_date", e.target.value || null)}
                className={`${CONTROL} cifra`}
              />
            </label>
            {!libro.document_id && (
              <label className="flex flex-col gap-1 text-ink-2">
                Páginas del libro
                <input
                  key={libro.total_pages}
                  type="number"
                  min={Math.max(1, libro.pages_read)}
                  max={100000}
                  defaultValue={libro.total_pages ?? ""}
                  onBlur={(e) => e.target.reportValidity() && guardar("total_pages", Number(e.target.value) || null)}
                  className={`${CONTROL} cifra w-28`}
                />
              </label>
            )}
          </div>
          <fieldset>
            <legend className="mb-3 font-display text-2xl font-semibold">Salas</legend>
            {salas.length ? (
              <div className="flex flex-wrap gap-2">
                {salas.map((s) => (
                  <label key={s.id} className="flex h-8 cursor-pointer items-center gap-2 rounded-full bg-sheet px-3 text-ink-2 hover:bg-soft has-checked:bg-accent-soft has-checked:text-accent-ink has-focus-visible:outline-2 has-focus-visible:outline-accent">
                    <input
                      type="checkbox"
                      defaultChecked={libro.subject_ids.includes(s.id)}
                      onChange={({ target }) => {
                        const dentro = target.checked;
                        cambiarSala(id, s.id, dentro).catch((e: Error) => {
                          target.checked = !dentro;
                          falla(e);
                        });
                      }}
                      className="accent-(--accent)"
                    />
                    {s.name}
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-muted">Crea una Sala en la barra lateral para agrupar tus libros.</p>
            )}
          </fieldset>
        </div>
        <section aria-label="Cuadernos" className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-display text-2xl font-semibold">Cuadernos</h2>
            <button type="button" onClick={nuevoCuaderno} className="text-ink-2 underline decoration-line underline-offset-4 hover:text-ink">
              Nuevo cuaderno
            </button>
          </div>
          {cuadernos.length ? (
            <ul className="flex flex-col gap-0.5">
              {cuadernos.map((p) => (
                <li key={p.id}>
                  <Link href={`/app/p/${p.id}`} className="block truncate rounded-control bg-sheet px-3 py-2 hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
                    {p.icon ? `${p.icon} ` : ""}
                    {p.title || <span className="text-muted">Sin título</span>}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted">Un cuaderno guarda lo que quieras escribir sobre este libro.</p>
          )}
        </section>
      </div>
    </section>
  );
}

/** Un dato que se lee como texto y se edita en el sitio: se guarda al salir o con Intro, y Esc lo deja como estaba. */
function Texto({ etiqueta, valor, vacio, obligatorio, className, onGuardar }: { etiqueta: string; valor: string; vacio?: string; obligatorio?: boolean; className: string; onGuardar: (v: string) => void }) {
  const campo = useRef<HTMLTextAreaElement>(null);
  const visto = useRef(valor);
  // Si el dato cambia por otro lado (el autor sacado del PDF), se muestra solo si aquí no hay nada sin guardar.
  useEffect(() => {
    if (campo.current!.value === visto.current) campo.current!.value = valor;
    visto.current = valor;
  }, [valor]);
  return (
    <textarea
      ref={campo}
      aria-label={etiqueta}
      title={etiqueta}
      rows={1}
      maxLength={300}
      defaultValue={valor}
      placeholder={vacio}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.preventDefault();
        if (e.key === "Escape") e.currentTarget.value = valor;
        e.currentTarget.blur();
      }}
      onBlur={(e) => {
        const v = e.target.value.replace(/\s+/g, " ").trim() || (obligatorio ? valor : "");
        e.target.value = v;
        onGuardar(v);
      }}
      className={`-mx-2 field-sizing-content w-[calc(100%+1rem)] resize-none rounded-control border border-transparent bg-transparent px-2 placeholder:text-muted hover:bg-(--velo) focus:border-line focus:bg-app ${className}`}
    />
  );
}

function EstadoPdf({ doc, hacer }: { doc: Document; hacer: (p: Promise<unknown>) => void }) {
  const reintentar = (
    <button type="button" className="underline" onClick={() => hacer(api.retryDocument(doc.id))}>
      Reintentar
    </button>
  );
  if (doc.status === "uploading")
    return (
      <p className="text-ink-2">
        El PDF no ha terminado de subirse.{" "}
        <button type="button" className="underline" onClick={() => hacer(api.completeDocument(doc.id))}>
          Confirmar subida
        </button>
      </p>
    );
  if (doc.status === "processing") return <p role="status" className="text-ink-2">Preparando el PDF…</p>;
  if (doc.status === "error" || doc.vectors === "error")
    return (
      <p className="text-err">
        {doc.error_message ?? "No se pudo preparar el PDF."} {reintentar}
      </p>
    );
  if (doc.vectors === "pending") return <p className="cifra text-ink-2">Preparando el asistente, {doc.progress} %</p>;
  if (doc.vectors === "no_key")
    return (
      <p className="text-ink-2">
        <Link href="/app/perfil#clave" className="underline">
          Agrega tu clave de OpenRouter
        </Link>{" "}
        para preguntarle al asistente sobre este libro.
      </p>
    );
  return null;
}
