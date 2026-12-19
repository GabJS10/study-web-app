# Mejoras a raiz de la puesta a prueba en el uso diario



&nbsp;

- ✅ Que la barra lateral se pueda colapsar
- ✅ Ahora mismo los pdf subidos se pierden, asi no puedo hacer pruebas dia a dia normalmente.
- ✅ En la lectura de pdf que haya controles para pasar de pagina y que se pueda pasar de pagina con las flechas del teclado.
- ✅ En la lectura de pdf, que pueda escribir el numero de la pagina, dar enter y que salte a la pagina.
- ✅ Al pasar rapido de paginas de pdf se muestra un parpadeo muy molesto, mejorar.
- ✅ En el lector pdf que haya un modo sepia y un modo oscuro.
- ✅ Al pasar rapido con el mouse en el scroll, se detiene, y aparece el parpadeo, esto hace que sea tedioso navegar por el pdf, mejorar.
- ✅ En las paginas cuando el titulo es muy largo este no se ve completo, tendria que verse todo el titulo y no cortarse.
- ✅ Cuando no se encuentra un documento aparece esto, pero deberia mostrar una pagina de error. ## Error Type

  Runtime ResponseException
  ## Error Message

  Unexpected server response (404) while retrieving PDF "[http://localhost:3000/api/v1/documents/01a250d8-f4c4-71fd-9fef-358cc031cf0c/file](http://localhost:3000/api/v1/documents/01a250d8-f4c4-71fd-9fef-358cc031cf0c/file)".
  ```
  at PdfView (app/app/d/\[id\]/pdf-view.tsx:198:7)
  
  at Reader (app/app/d/\[id\]/reader.tsx:195:13)
  
  at ReaderById (app/app/d/\[id\]/page.tsx:18:10)
  
  at ReaderRoute (app/app/d/\[id\]/page.tsx:11:7)
  ```
  ## Code Frame

    196 |       className="absolute inset-0 overflow-auto"

    197 |     >

  &gt; 198 |       &lt;Document
  ```
    |       ^
  ```

    199 |         file={p.url}

    200 |         options={PDF\_OPTIONS}

    201 |         loading={&lt;p className="p-6 text-muted"&gt;Cargando PDF…&lt;/p&gt;}

  Next.js version: 16.4.6 (Turbopack)

  
- ✅ A veces openrouter manda el error 429 cuando se procesa un archivo.
- ✅ Cuando se toma una nota en el pdf al guardarla parpadea, tambien cuando preciono la X del menu de tomar nota, es molesto.
- ✅ A veces el menu que sale al seleccionar un texto en el pdf puede no verse por completo cuando se selecciona una palabra que esta a los bordes.
- ✅ En el lector PDF si se le hace un scroll a la pagina (es decir, el scroll del navegador, no de la app web) uno se da cuenta que puede hacer scroll mas alla del contenido de la pagina, mostrandose un fondo totalmente oscuro.



## Siguientes mejoras (anotadas el 12 dic. 2026)

- ✅ Que cada usuario ponga su propia API key de OpenRouter, para que no se consuman mis créditos (el repo es público).
- ✅ Diseñar Buscar como lo tenemos en el artifact del diseño «Mesa de estudio» ([https://claude.ai/artifact/5yZrXu5aronoj1TWTA3jAe](https://claude.ai/artifact/5yZrXu5aronoj1TWTA3jAe)).
- ✅ Diseñar un logo para la app: «Puertas» ([https://claude.ai/artifact/UJsBZ6KZWJH6o7gXc9e1Z1](https://claude.ai/artifact/UJsBZ6KZWJH6o7gXc9e1Z1)).
- Elegir el nombre de la app. Si cambia, hay que dibujar las letras del logo otra vez (`web/app/logo.tsx`).
- ✅ Que al subir un PDF se vea una barra de progreso.

### Nuevas mejoras (17 dic. 2026)

- ✅ En la pagina hoy no sale toda la informacion que deberia, por ejemplo, tengo registrada una lectura en la agenda con cuantas apginas he leido, etc. Ese tipo de cosas deberian aparecer.
- ✅ En pagina tenemos una opcion para /Resumir. Pero si la pagina no tiene contenido no hace nada. Lo que se me ocurre es darle al usuario de generar un resumen a partir de las referencias que tenga esa pagina, como los subrayados enlazados y sus notas.
### Nuevas mejoras (18 dic. 2026)

Plan: `docs/plan-mejoras-4.md`.

- ✅ En las páginas, al seleccionar texto, que salgan también las opciones de IA (Resumir, Explicar, Mapa conceptual, Flashcards, Quiz).
- ✅ En el PDF, al seleccionar texto que cruza varias páginas (p. ej. del capítulo 2 al 3 de la Retórica) no sale el menú para darle a Explicar. Que funcione: un subrayado por cada página tocada y la IA con todo el texto.
- ✅ Bug: al seleccionar un texto en el PDF y darle a «Enlazar a página», el PDF salta al inicio.
- ✅ En el chat del asistente, un botón para borrar el chat y empezar de nuevo.
- ✅ Bug: al hacer clic en una referencia dentro de una página, que debería llevar a cierta página del PDF, no salta.
- ✅ Lo que se llamaba «Mapa conceptual» era un mapa mental (Mermaid `mindmap`, un árbol): ahora se llama «Mapa mental», y hay un «Mapa conceptual» nuevo (Mermaid `flowchart` con conceptos y relaciones con nombre, también entre ramas).
- ✅ En la barra lateral, una página con subpáginas se contrae y se expande como las materias.
- ✅ Los diagramas (mapas incluidos) se abren en grande con un clic: en esa ventana, clic acerca hacia ese punto, Alt+clic aleja, arrastrar mueve y Ctrl/⌘ + rueda o pellizco hace zoom solo al diagrama. Se editan con «Editar».
