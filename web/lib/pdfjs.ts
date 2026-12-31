// pdf.js con su worker y sus recursos. Pesa: se importa solo desde lo que ya se carga aparte (el visor, la portada al subir).
import { pdfjs } from "react-pdf";

// El worker sale del bundle (misma versión que fija react-pdf), sin CDN.
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
// Recursos que pdf.js pide aparte (los copia el postinstall a public/pdfjs). Sin wasm no decodifica JPX ni JBIG2 y los
// PDF escaneados salen en blanco. Constante de módulo: un objeto nuevo en cada render haría que react-pdf recargue el PDF.
export const PDF_OPTIONS = {
  wasmUrl: "/pdfjs/wasm/",
  cMapUrl: "/pdfjs/cmaps/",
  standardFontDataUrl: "/pdfjs/standard_fonts/",
  iccUrl: "/pdfjs/iccs/",
};

export { pdfjs };
