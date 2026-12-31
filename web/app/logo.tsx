// Identidad de Atril: el libro abierto sobre el atril y el nombre. El dibujo es también el icono (icon.svg, favicon.ico, apple-icon.png).
/** `className` da el alto del dibujo y la tinta del nombre; `marca`, el color del dibujo. */
export function Logo({ className, marca = "text-accent" }: { className: string; marca?: string }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg viewBox="200 330 624 530" fill="currentColor" aria-hidden className={`w-auto ${marca} ${className}`}>
        <path d="M228 372C328 330 432 338 504 392V640C432 588 328 578 228 618ZM520 392C592 338 696 330 796 372V618C696 578 592 588 520 640Z" />
        <rect x="206" y="657" width="612" height="30" rx="15" />
        <rect x="494" y="688" width="36" height="140" rx="8" />
        <rect x="372" y="824" width="280" height="34" rx="17" />
      </svg>
      <span className="text-[15px] font-bold tracking-[0.32em] uppercase">Atril</span>
    </span>
  );
}
