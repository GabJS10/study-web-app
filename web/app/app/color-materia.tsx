// El color de cada materia, fuera de la barra lateral. La barra (siempre montada) lo publica como variable CSS y cada
// pantalla lo pinta solo con el id: así cambia en todas a la vez, sin volver a pedir las materias.
import type { Id, Subject } from "@/lib/api-types";

export const SIN_COLOR = "#857e72"; // sin elegir todavía: este gris se ve en los dos temas

const variable = (id: Id) => `--materia-${id}`;

export function publicarColores(subjects: Pick<Subject, "id" | "color">[]) {
  for (const s of subjects) document.documentElement.style.setProperty(variable(s.id), s.color ?? SIN_COLOR);
}

/** El cuadrito de la materia. Decorativo: el nombre va al lado o en el selector. */
export function CuadroMateria({ id }: { id: Id }) {
  return (
    <span
      aria-hidden="true"
      data-materia={id}
      className="inline-block size-2.5 shrink-0 rounded-[2px] border border-ink/25"
      style={{ background: `var(${variable(id)}, ${SIN_COLOR})` }}
    />
  );
}
