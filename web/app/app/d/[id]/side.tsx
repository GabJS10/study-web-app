"use client";

// Paneles del lector que se abren desde un subrayado (fase 5): sus notas de texto plano y «Enlazar a página».
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { v7 } from "uuid";
import { api } from "@/lib/api-client";
import type { EntityType, Highlight, MentionResult, Note, OutgoingLink } from "@/lib/api-types";
import { hrefFor, References } from "../../references";

const field = "w-full rounded-control border border-line bg-sheet px-2 py-1.5 text-sm text-ink";
const small = "rounded-control border border-line px-2 py-1 text-xs text-ink-2 hover:bg-app focus-visible:outline-2 focus-visible:outline-accent";
const MAX_BODY = 20000;

export type LinkSource = { type: "highlight" | "note"; id: string; label: string };

/** Notas de un subrayado: crear, editar, mandar a la papelera, enlazar y ver sus referencias. */
export function NotePanel(p: {
  highlight: Highlight;
  notes: Note[];
  onCreated: (n: Note) => void;
  onSaved: (n: Note) => void;
  onDeleted: (id: string) => void;
  onLink: (s: LinkSource) => void;
  onClose: () => void;
  run: <T>(f: () => Promise<T>) => Promise<T | null>;
}) {
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  // El id se conserva para el mismo texto hasta que se guarda: un reintento tras un fallo de red no duplica la nota.
  const sent = useRef<{ id: string; body: string } | null>(null);
  const create = async () => {
    const body = draft.trim();
    if (!body || saving) return;
    if (sent.current?.body !== body) sent.current = { id: v7(), body };
    const { id } = sent.current;
    setSaving(true);
    const n = await p.run(() => api.createNote({ id, body, highlight_id: p.highlight.id }));
    setSaving(false);
    if (n) {
      sent.current = null;
      p.onCreated(n);
      setDraft((d) => (d.trim() === body ? "" : d)); // lo escrito mientras se guardaba se queda
    }
  };
  return (
    <section aria-label="Notas del subrayado" className="flex flex-col gap-2 rounded-block border border-line p-2">
      <header className="flex items-start gap-2">
        <p className="line-clamp-2 flex-1 text-xs text-muted">«{p.highlight.text}»</p>
        <button type="button" onClick={p.onClose} className={small} aria-label="Cerrar notas">
          ✕
        </button>
      </header>
      <OutgoingLinks type="highlight" id={p.highlight.id} run={p.run} />
      {p.notes.map((n) => (
        <NoteItem key={n.id} note={n} {...p} />
      ))}
      <label className="flex flex-col gap-1 text-xs text-ink-2">
        Nueva nota del subrayado
        <textarea rows={3} maxLength={MAX_BODY} value={draft} onChange={(e) => setDraft(e.target.value)} className={field} />
      </label>
      <button type="button" disabled={!draft.trim() || saving} onClick={create} className="w-fit rounded-control bg-accent px-2 py-1 text-xs font-medium text-on-accent disabled:opacity-50">
        Guardar nota
      </button>
    </section>
  );
}

function NoteItem({ note, onSaved, onDeleted, onLink, run }: { note: Note } & Parameters<typeof NotePanel>[0]) {
  const [body, setBody] = useState(note.body);
  const changed = body.trim() && body.trim() !== note.body;
  return (
    <article aria-label="Nota" className="flex flex-col gap-1 border-b border-line pb-2">
      <label className="sr-only" htmlFor={`nota-${note.id}`}>
        Editar nota
      </label>
      <textarea id={`nota-${note.id}`} rows={3} maxLength={MAX_BODY} value={body} onChange={(e) => setBody(e.target.value)} className={field} />
      <div className="flex flex-wrap gap-1">
        {changed && (
          <button type="button" className={small} onClick={() => run(async () => onSaved(await api.updateNote(note.id, { body: body.trim() })))}>
            Guardar cambios
          </button>
        )}
        <button type="button" className={small} onClick={() => onLink({ type: "note", id: note.id, label: note.body.split("\n", 1)[0] })}>
          Enlazar a página
        </button>
        <button
          type="button"
          className={small}
          onClick={() =>
            run(async () => {
              await api.deleteNote(note.id);
              onDeleted(note.id);
            })
          }
        >
          Papelera
        </button>
      </div>
      <OutgoingLinks type="note" id={note.id} run={run} />
      <References targets={[{ type: "note", id: note.id }]} empty="Nada enlaza a esta nota." />
    </article>
  );
}

/** Lo que enlaza un subrayado o una nota (creado con «Enlazar a página»): ir al destino o quitar el enlace. */
function OutgoingLinks({ type, id, run }: { type: EntityType; id: string; run: <T>(f: () => Promise<T>) => Promise<T | null> }) {
  const [items, setItems] = useState<OutgoingLink[]>([]);
  useEffect(() => {
    let live = true;
    api.listLinks(type, id).then((r) => live && setItems(r.items), () => {});
    return () => {
      live = false;
    };
  }, [type, id]);
  if (!items.length) return null;
  return (
    <ul aria-label="Enlaces" className="flex flex-col gap-1 text-xs">
      {items.map((l) => (
        <li key={l.id} className="flex items-center gap-1">
          <Link href={hrefFor(l.target_type, l.target_id)} className={`flex-1 truncate text-accent-ink underline ${l.broken ? "line-through" : ""}`}>
            → {l.target_label}
            {l.broken && <span className="sr-only"> (en la papelera)</span>}
          </Link>
          <button
            type="button"
            aria-label={`Quitar enlace a «${l.target_label}»`}
            onClick={() => run(async () => (await api.deleteLink(l.id), setItems((xs) => xs.filter((x) => x.id !== l.id))))}
            className={small}
          >
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}

const SEARCH_DELAY_MS = 250;

/** «Enlazar a página»: busca páginas por título y crea el enlace desde el subrayado o la nota (POST /links). */
export function LinkPanel({ source, onClose, run }: { source: LinkSource; onClose: () => void; run: <T>(f: () => Promise<T>) => Promise<T | null> }) {
  const [q, setQ] = useState("");
  const buscar = useRef<HTMLInputElement>(null);
  // Foco sin desplazar: autoFocus llega antes de que la tarjeta se coloque (arriba del todo) y el PDF saltaba al inicio.
  useEffect(() => buscar.current?.focus({ preventScroll: true }), []);
  const [results, setResults] = useState<MentionResult[]>([]);
  const [done, setDone] = useState("");

  useEffect(() => {
    const text = q.trim().slice(0, 100);
    if (!text) return;
    let live = true;
    const t = setTimeout(() => api.searchMentions(text, ["page"]).then((r) => live && setResults(r.items), () => {}), SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);

  const link = (r: MentionResult) =>
    run(async () => {
      await api.createLink({ id: v7(), source_type: source.type, source_id: source.id, target_type: "page", target_id: r.id });
      setDone(`Enlazado a «${r.label}».`);
    });

  return (
    <section aria-label="Enlazar a página" className="flex flex-col gap-2 rounded-block border border-line p-2">
      <header className="flex items-start gap-2">
        <p className="line-clamp-2 flex-1 text-xs text-muted">
          Enlazar {source.type === "note" ? "la nota" : "el subrayado"} «{source.label}» a una página
        </p>
        <button type="button" onClick={onClose} className={small} aria-label="Cerrar enlazar">
          ✕
        </button>
      </header>
      <label className="flex flex-col gap-1 text-xs text-ink-2">
        Buscar página
        <input ref={buscar} type="search" value={q} onChange={(e) => setQ(e.target.value)} className={field} />
      </label>
      {q.trim() && (
        <ul className="flex flex-col gap-1">
          {results.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => link(r)} className="w-full rounded-control p-1.5 text-left text-sm hover:bg-app focus-visible:outline-2 focus-visible:outline-accent">
                {r.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {done && (
        <p role="status" className="text-xs text-accent-ink">
          {done}
        </p>
      )}
    </section>
  );
}
