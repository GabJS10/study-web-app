"use client";

// El color de cada Sala, fuera de la barra lateral. La barra (siempre montada) lo publica como variable CSS y cada
// pantalla lo pinta solo con el id: así cambia en todas a la vez, sin volver a pedir las Salas.
import { useEffect, useEffectEvent, useRef } from "react";
import type { Id, Subject } from "@/lib/api-types";

export const SIN_COLOR = "#857e72"; // sin elegir todavía: este gris se ve en los dos temas

const variable = (id: Id) => `--materia-${id}`;

export function publicarColores(subjects: Pick<Subject, "id" | "color">[]) {
  for (const s of subjects) document.documentElement.style.setProperty(variable(s.id), s.color ?? SIN_COLOR);
}

/** El color de una Sala, para `style`. */
export const colorDe = (id: Id) => `var(${variable(id)}, ${SIN_COLOR})`;

/** El cuadrito de la Sala. Decorativo: el nombre va al lado o en el selector. */
export function CuadroMateria({ id }: { id: Id }) {
  return (
    <span
      aria-hidden="true"
      data-materia={id}
      className="inline-block size-2.5 shrink-0 rounded-[2px] border border-ink/25"
      style={{ background: colorDe(id) }}
    />
  );
}

/** El cuadrito de la Sala es el selector de color del navegador: él muestra el color mientras se elige. */
export function ColorMateria({ label, color, onElegir }: { label: string; color: string | null; onElegir: (color: string, deshacer: () => void) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const valor = color ?? SIN_COLOR;
  const elegir = useEffectEvent((el: HTMLInputElement) => {
    const elegido = el.value;
    // defaultValue es el último color guardado. Si ya se eligió otro, ese se queda.
    onElegir(elegido, () => {
      if (el.value === elegido) el.value = el.defaultValue;
    });
  });
  useEffect(() => {
    ref.current!.defaultValue = ref.current!.value = valor;
  }, [valor]);
  useEffect(() => {
    // El `change` del navegador llega una vez, al terminar; el onChange de React, con cada movimiento dentro del selector.
    const el = ref.current!;
    const listener = () => elegir(el);
    el.addEventListener("change", listener);
    return () => el.removeEventListener("change", listener);
  }, []);
  return (
    <input
      ref={ref}
      type="color"
      defaultValue={valor}
      aria-label={label}
      title={label}
      className="-mx-1 size-5 shrink-0 cursor-pointer appearance-none rounded-[4px] border-0 bg-transparent p-[5px] [&::-moz-color-swatch]:rounded-[2px] [&::-moz-color-swatch]:border [&::-moz-color-swatch]:border-ink/25 [&::-webkit-color-swatch]:rounded-[2px] [&::-webkit-color-swatch]:border [&::-webkit-color-swatch]:border-ink/25 [&::-webkit-color-swatch-wrapper]:p-0"
    />
  );
}
