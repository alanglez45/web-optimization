# imgopt — Optimizador de imágenes

Script de Node.js que convierte imágenes **PNG/JPG → WebP + AVIF** usando la librería [sharp](https://sharp.pixelplumbing.com/). Los archivos originales **nunca se modifican**: las versiones optimizadas se guardan aparte.

| Input | Output |
|---|---|
| `foto.png` | `optimized/foto.webp` + `optimized/foto.avif` |

- **WebP** — soporte ~97% de navegadores, buen equilibrio calidad/peso
- **AVIF** — máxima compresión, ~90% de soporte
- Al final imprime una tabla con tamaños original/optimizado y el % ahorrado

## Requisitos

- **Node.js 18+**
- Dependencia `sharp` (ya instalada en este repo)
- `package.json` con `"type": "module"` (el script usa sintaxis ESM)

## Cómo correrlo

Siempre desde la raíz `web-optimization/`, nunca desde dentro de `scripts/`.

El `package.json` de la raíz define dos atajos: `optimize` (simple) y `optimize:all` (recursivo). Ejemplos:

```bash
npm run optimize -- ./images/imgs                        # carpeta simple
npm run optimize:all -- ./images/imgs                    # incluidas subcarpetas
npm run optimize -- logo.png banner.jpg                  # archivos concretos
npm run optimize -- -q 60 -r ./images/imgs               # calidad 60, recursivo
npm run optimize -- -w 480,768,1200,1920 ./images/imgs   # variantes responsivas
npm run optimize -- --webp ./images/imgs                 # solo WebP
npm run optimize -- --avif ./images/imgs                 # solo AVIF
npm run optimize -- --force -r ./images/imgs             # regenerar todo
npm run optimize -- --lossless logo.png                  # sin pérdida (logos/iconos)
npm run optimize -- --effort 9 --avif ./images/imgs      # máxima compresión AVIF
npm run optimize -- --no-detect ./images/imgs            # desactivar detección de gráficos
```

También puedes invocar `node` directamente con la ruta completa:

```bash
node images/scripts/imgopt.mjs ./images/imgs
```

Las rutas que pasas como argumento se resuelven desde donde ejecutes el comando. Para imágenes fuera del proyecto usa rutas absolutas:

```bash
npm run optimize -- "/Users/alanglez/Desktop/mis-fotos"
```

## Imágenes y resultados

Las imágenes van en cualquier subcarpeta de `images/`; la convención es `images/<tu-carpeta>/`. El script no exige estructura y acepta archivos individuales o carpetas completas.

```text
web-optimization/
├── package.json        ← npm run optimize se ejecuta aquí
└── images/
    ├── imgs/           ← mete aquí tus PNG/JPG (o crea tu propia carpeta)
    └── scripts/
        └── imgopt.mjs  ← el script vive aquí, no en la raíz
```

Cada carpeta con imágenes recibe su propia subcarpeta **`optimized/`** junto a los originales. Con `-r`, cada subcarpeta recibe la suya.

| Caso | Resultado |
|---|---|
| `images/imgs/foto.png` | `images/imgs/optimized/foto.webp` + `.avif` |
| `images/imgs/sub/img.jpg` | `images/imgs/sub/optimized/img.webp` + `.avif` |
| Segunda ejecución sin cambios | Todo aparece como `(skipped, exists)` |
| Segunda ejecución con `--force` | Regenera todos los archivos |

## Flags

| Flag | Descripción | Default |
|---|---|---|
| `-q, --quality <n>` | Calidad base 1-100 | 80 |
| `--webp-quality <n>` | Calidad específica para WebP | igual que `-q` |
| `--avif-quality <n>` | Calidad específica para AVIF | `-q` − 5 |
| `--effort <n>` | Esfuerzo del encoder 0-9 (WebP admite máx. 6); más alto comprime mejor a costa de velocidad | WebP 4 / AVIF 6 |
| `--lossless` | Codificación sin pérdida para todos los archivos | false |
| `--no-detect` | Desactivar la detección automática de gráficos | detección activada |
| `-w, --widths <lista>` | Variantes responsivas (ej. `480,768,1200`) | desactivado |
| `-r, --recursive` | Procesar subcarpetas | false |
| `--webp` | Generar solo WebP | ambos formatos |
| `--avif` | Generar solo AVIF | ambos formatos |
| `--force` | Sobreescribir existentes | false |
| `--skip-larger` | Descartar outputs que pesen ≥ al original | false |
| `-h, --help` | Mostrar ayuda | - |

## Calidad por formato

Las escalas de compresión de AVIF y WebP **no son comparables**: un q80 en AVIF se ve mejor que un q80 en WebP a peso equivalente. Por eso el default aplica un offset automático — con `-q 80`, WebP sale a **80** y AVIF a **75** — para que ambos alcancen una calidad visual parecida con el menor peso posible. Usa `--webp-quality` y/o `--avif-quality` para controlar cada formato por separado.

Sobre `--effort`: subirlo reduce el peso sin tocar la calidad percibida (el default de AVIF es 6; pasar a 9 da mejoras marginales pero tarda bastante más). En WebP libvips admite como máximo 6.

## Detección automática de gráficos (`--no-detect`)

Antes de convertir, el script muestrea cada imagen (a ~128px) y cuenta colores únicos:

- **≤ 2048 colores** → se asume logo, icono o diagrama y se codifica **sin pérdida** automáticamente (aparece en el log como `graphic detected`). Para gráficos planos, lossless suele pesar igual o menos que lossy sin artefactos en bordes.
- **Más colores** → foto: se usa lossy con la calidad configurada.
- Con quality ≥ 85 (sin lossless), AVIF usa chroma `4:4:4` para evitar sangrado de color en texto y bordes duros (capturas de UI).

Desactiva todo esto con `--no-detect` o fuerza lossless global con `--lossless`. La detección es una heurística: si un logo muy grande con ruido JPEG no se detecta, usa `--lossless` manualmente.

## Imágenes responsivas (`-w, --widths`)

Con `-w` el script genera una copia por cada ancho indicado **más la versión a tamaño completo** (ejemplo de uso en [Cómo correrlo](#cómo-correrlo)).

Reglas:

- **Nunca hace upscale:** un breakpoint solo se genera si la imagen original es más ancha que él. Una imagen de 900px con `-w 480,768,1200` produce solo `480w`, `768w` y `full`.
- Si ningún breakpoint aplica (imagen muy pequeña), solo sale la versión completa.
- Las variantes usan el sufijo `-<ancho>w`; el tamaño completo conserva el nombre simple.
- La tabla final muestra una fila por variante (columna `Width`).
- El skip/reproceso funciona por variante: `--force` regenera todo, incluidas las variantes.

Para servirlas en HTML, combina `<picture>` con `srcset` + `sizes` — el navegador descarga automáticamente la variante que mejor se ajuste al ancho real del contenedor y al soporte de formatos del dispositivo:

```html
<picture>
  <source
    type="image/avif"
    sizes="(max-width: 600px) 480px, 100vw"
    srcset="foto-480w.avif 480w, foto-768w.avif 768w, foto.avif 1200w">
  <source
    type="image/webp"
    sizes="(max-width: 600px) 480px, 100vw"
    srcset="foto-480w.webp 480w, foto-768w.webp 768w, foto.webp 1200w">
  <img src="foto.png" alt="Descripción">
</picture>
```

## Notas

- **Calidad recomendada:** 80 para uso general; **85-90 para capturas de UI con texto** — a partir de 85 el script sube automáticamente AVIF a chroma `4:4:4` para preservar texto y bordes duros; 60 para fotos grandes donde el peso importa más que el detalle.
- **Logos e iconos:** no hace falta nada manual — si tienen pocos colores, la detección automática los codifica sin pérdida ([ver sección](#detección-automática-de-gráficos---no-detect)).
- **¿Un output pesa más que el original?** Es normal con JPEGs ya muy comprimidos: recodificar a calidad mayor los engorda. Baja `-q` (60 suele bastar) o usa `--skip-larger` para descartarlos automáticamente.
- Usa `sharp` (libvips): procesamiento nativo rápido, sin comandos externos del sistema.
- Si usas Next.js no necesitas esto manualmente: el componente `<Image>` ya optimiza automáticamente.
