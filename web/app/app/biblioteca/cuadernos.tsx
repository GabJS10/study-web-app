"use client";

// Los cuadernos de un libro: se ven y se crean igual en su ficha y en el lector.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { v7 } from "uuid";
import { api, notifyPagesChanged, PAGES_CHANGED } from "@/lib/api-client";
import type { Id, PageSummary } from "@/lib/api-types";
import { buildTree, positionAtEnd } from "@/lib/tree";
import { Aviso } from "./estante";

export function Cuadernos({ libro }: { libro: Id }) {
  const router = useRouter();
  const [cuadernos, setCuadernos] = useState<PageSummary[] | null>(null);
  const [error, setError] = useState("");
  const turno = useRef(0); // solo vale la respuesta más nueva
  const cargar = useCallback(async () => {
    const n = ++turno.current;
    try {
      const { items } = await api.listAllPages();
      if (n !== turno.current) return;
      setCuadernos(buildTree(items.filter((p) => p.reading_id === libro)).map((x) => x.page));
      setError("");
    } catch (e) {
      if (n === turno.current) setError((e as Error).message);
    }
  }, [libro]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
    cargar();
    window.addEventListener(PAGES_CHANGED, cargar);
    return () => window.removeEventListener(PAGES_CHANGED, cargar);
  }, [cargar]);
  const nuevo = async () => {
    if (!cuadernos) return;
    try {
      const p = await api.createPage({ id: v7(), subject_id: null, reading_id: libro, parent_page_id: null, position: positionAtEnd(cuadernos) });
      notifyPagesChanged();
      router.push(`/app/p/${p.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section aria-label="Cuadernos" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-display text-2xl font-semibold">Cuadernos</h2>
        <button type="button" disabled={!cuadernos} onClick={nuevo} className="text-ink-2 underline decoration-line underline-offset-4 hover:text-ink disabled:opacity-40">
          Nuevo cuaderno
        </button>
      </div>
      <Aviso error={error} onReintentar={cargar} />
      {cuadernos &&
        (cuadernos.length ? (
          <ul className="flex flex-col gap-0.5">
            {cuadernos.map((p) => (
              <li key={p.id}>
                <Link href={`/app/p/${p.id}`} className="block truncate rounded-control bg-soft px-3 py-2 hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent">
                  {p.icon ? `${p.icon} ` : ""}
                  {p.title || <span className="text-muted">Sin título</span>}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">Un cuaderno guarda lo que quieras escribir sobre este libro.</p>
        ))}
    </section>
  );
}
