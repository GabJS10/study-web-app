"use client";

// Añadir libros desde cualquier pantalla: soltar PDF en la ventana, elegirlos, o escribir la ficha de uno en papel.
// Va una vez, en el layout: las subidas siguen aunque se cambie de pantalla.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { v7 } from "uuid";
import { allPages } from "@/lib/all-pages";
import { api, notifyLibraryChanged, uploadDocument } from "@/lib/api-client";
import type { CreateReading } from "@/lib/api-types";
import { positionAtEnd } from "@/lib/tree";
import { ANADIR } from "./abrir-anadir";
import { PRIMARIO } from "./estante";
import { completarDesdeArchivo } from "./portada-pdf";

const PDF = "application/pdf";
const CAMPO = "h-8 w-full rounded-control border border-line bg-app px-2 text-sm text-ink";
/** ¿Se arrastra algún PDF? Si el navegador no dice el tipo hasta soltar, se supone que sí. */
const traePdf = (d: DataTransfer | null) => !!d?.types.includes("Files") && (!d.items.length || [...d.items].some((i) => i.type === PDF));
const enDocumentos = () => location.pathname === "/app/documentos"; // tiene su propia zona, que además elige la Sala

export function Anadir() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const cola = useRef<Promise<unknown>>(Promise.resolve()); // las subidas van de a una
  const intento = useRef<CreateReading | null>(null); // el alta en papel que falló: quizá sí llegó al servidor
  const [encima, setEncima] = useState(false);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const subir = useCallback(
    function subir(file: File, id = v7()) {
      const titulo = file.name.replace(/\.pdf$/i, "");
      const aviso = { id: `subida-${id}`, duration: Infinity, action: undefined };
      // aria-hidden: el lector de pantalla anuncia que se está subiendo, no cada porcentaje.
      const avance = (texto: string) => toast.loading(`Subiendo «${titulo}»`, { ...aviso, description: <span aria-hidden="true" className="cifra">{texto}</span> });
      avance("En espera…");
      cola.current = cola.current.then(async () => {
        try {
          avance("Preparando…");
          await uploadDocument(file, null, (p) => avance(p < 100 ? `${p} %` : "Confirmando…"), id);
        } catch (e) {
          // Con el mismo id: reintentar no crea otro libro.
          toast.error(`No se pudo subir «${titulo}»`, { ...aviso, description: (e as Error).message, action: { label: "Reintentar", onClick: () => subir(file, id) } });
          return;
        } finally {
          notifyLibraryChanged();
        }
        toast.success(`«${titulo}» está en tu biblioteca`, { ...aviso, description: undefined, duration: 10_000, action: { label: "Ver ficha", onClick: () => router.push(`/app/l/${id}`) } });
        await completarDesdeArchivo(file, id).catch(() => {}); // sin portada queda la tipográfica, y se intenta otra vez al abrirlo
      });
    },
    [router],
  );
  const anadir = useCallback(
    (files: Iterable<File>) => {
      const pdfs = [...files].filter((f) => f.type === PDF);
      if (!pdfs.length) return void toast.error("Solo se pueden añadir archivos PDF.");
      dialog.current?.close();
      pdfs.forEach((f) => subir(f));
    },
    [subir],
  );

  useEffect(() => {
    const abrir = () => {
      setError("");
      if (!dialog.current?.open) dialog.current?.showModal();
    };
    window.addEventListener(ANADIR, abrir);
    return () => window.removeEventListener(ANADIR, abrir);
  }, []);

  useEffect(() => {
    // Un PDF es siempre un libro nuevo, también sobre el editor, que solo admite imágenes: por eso en captura.
    const sobre = (e: DragEvent) => {
      if (!traePdf(e.dataTransfer) || enDocumentos()) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer!.dropEffect = "copy";
      setEncima(true);
    };
    const suelta = (e: DragEvent) => {
      setEncima(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (enDocumentos() || !files.some((f) => f.type === PDF)) return;
      e.preventDefault();
      e.stopPropagation();
      anadir(files);
    };
    // Lo demás que nadie recogió: sin esto el navegador abriría el archivo y saldría de la app.
    const sobreOtro = (e: DragEvent) => void (e.dataTransfer?.types.includes("Files") && e.preventDefault());
    const sueltaOtro = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.files.length) return;
      e.preventDefault();
      anadir(e.dataTransfer.files);
    };
    const sale = (e: DragEvent) => void (!e.relatedTarget && setEncima(false)); // salió de la ventana
    window.addEventListener("dragover", sobre, true);
    window.addEventListener("drop", suelta, true);
    window.addEventListener("dragover", sobreOtro);
    window.addEventListener("drop", sueltaOtro);
    window.addEventListener("dragleave", sale);
    return () => {
      window.removeEventListener("dragover", sobre, true);
      window.removeEventListener("drop", suelta, true);
      window.removeEventListener("dragover", sobreOtro);
      window.removeEventListener("drop", sueltaOtro);
      window.removeEventListener("dragleave", sale);
    };
  }, [anadir]);

  async function enPapel(form: HTMLFormElement) {
    const d = new FormData(form);
    const texto = (k: string) => String(d.get(k)).trim();
    setGuardando(true);
    setError("");
    try {
      const datos = { title: texto("titulo"), author: texto("autor") || null, total_pages: Number(texto("paginas")) || null };
      const previo = intento.current;
      // Los mismos datos otra vez: el mismo cuerpo, con su id, para no crear dos libros.
      if (!previo || previo.title !== datos.title || previo.author !== datos.author || previo.total_pages !== datos.total_pages)
        intento.current = { id: v7(), ...datos, position: positionAtEnd(await allPages(api.listReadings)) };
      const { id } = await api.createReading(intento.current!);
      intento.current = null;
      form.reset();
      dialog.current?.close();
      notifyLibraryChanged();
      router.push(`/app/l/${id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <>
      {encima && (
        <div role="status" className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-scrim">
          <p className="rounded-sheet bg-sheet px-8 py-6 font-display text-3xl font-semibold text-ink shadow-sheet">Suelta el PDF para añadirlo</p>
        </div>
      )}
      <dialog
        ref={dialog}
        aria-labelledby="anadir-titulo"
        onClick={(e) => e.target === dialog.current && dialog.current?.close()} // el fondo
        onKeyDown={(e) => e.stopPropagation()} // los atajos de la pantalla de atrás no actúan
        className="aparece-sube m-auto w-[calc(100%-2rem)] max-w-[440px] rounded-sheet border border-line bg-sheet text-ink shadow-sheet backdrop:bg-scrim"
      >
        <div className="flex flex-col gap-6 p-6">
          <div className="flex items-start justify-between gap-4">
            <h2 id="anadir-titulo" className="font-display text-3xl leading-none font-semibold">
              Añadir un libro
            </h2>
            <button type="button" onClick={() => dialog.current?.close()} className="rounded-control px-2 py-0.5 text-sm text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
              Cerrar
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <label className={`${PRIMARIO} cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent`}>
              Elegir un PDF
              <input
                type="file"
                accept={PDF}
                multiple
                className="sr-only"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  if (files.length) anadir(files);
                }}
              />
            </label>
            <p className="text-ink-2">También puedes soltarlo en cualquier pantalla.</p>
          </div>
          <form
            className="flex flex-col gap-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              enPapel(e.currentTarget);
            }}
          >
            <h3 className="font-display text-xl font-semibold">Libro en papel</h3>
            <label className="flex flex-col gap-1">
              Título
              <input name="titulo" required pattern=".*\S.*" title="Escribe un título" maxLength={300} autoComplete="off" className={CAMPO} />
            </label>
            <div className="flex gap-3">
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                Autor
                <input name="autor" maxLength={300} autoComplete="off" className={CAMPO} />
              </label>
              <label className="flex w-24 flex-col gap-1">
                Páginas
                <input name="paginas" type="number" min={1} max={100000} className={`${CAMPO} cifra`} />
              </label>
            </div>
            {error && (
              <p role="alert" className="text-err">
                {error}
              </p>
            )}
            <button type="submit" disabled={guardando} className="h-8 w-fit rounded-control border border-line px-3 font-medium hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50">
              Añadir libro en papel
            </button>
          </form>
        </div>
      </dialog>
    </>
  );
}
