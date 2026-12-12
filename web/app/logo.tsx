// Logo «Puertas»: las letras macizas y la O partida en dos hojas. Lienzo: https://claude.ai/artifact/UJsBZ6KZWJH6o7gXc9e1Z1#artboard-Puertas
// La tinta es el color del texto; la segunda hoja de la O lleva el suyo. La O sola es el icono (icon.svg, favicon.ico, apple-icon.png).
const LETRAS =
  "M0 0H62V29H26V37H62V63H26V71H62V100H0Z" + // E
  "M135 0H100A31 31 0 0 0 100 62H109V70H69V100H104A31 31 0 0 0 104 38H95V30H135Z" + // S
  "M142 0H206V30H190V100H158V30H142Z" + // T
  "M213 0H245V66A4 4 0 0 0 253 66V0H285V64A36 36 0 0 1 213 64Z" + // U
  "M292 0H316A50 50 0 0 1 316 100H292ZM324 24V76C341 64 341 36 324 24Z" + // D
  "M373 0H403V100H373Z" + // I
  "M462 0A50 50 0 0 0 462 100ZM452 24V76C435 64 435 36 452 24Z"; // O, primera hoja
const HOJA = "M470 0A50 50 0 0 1 470 100ZM480 24V76C497 64 497 36 480 24Z";

/** El rótulo. `className` da el alto y la tinta; `hoja`, el color de la segunda hoja de la O. */
export function Logo({ className, hoja = "fill-focus-solid" }: { className: string; hoja?: string }) {
  return (
    <svg viewBox="0 0 521 100" role="img" aria-label="Estudio" className={`w-auto ${className}`}>
      <path fillRule="evenodd" fill="currentColor" d={LETRAS} />
      <path fillRule="evenodd" className={hoja} d={HOJA} />
    </svg>
  );
}
