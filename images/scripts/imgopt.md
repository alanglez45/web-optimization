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
| `-q, --quality <n>` | Calidad 1-100 | 80 |
| `-w, --widths <lista>` | Variantes responsivas (ej. `480,768,1200`) | desactivado |
| `-r, --recursive` | Procesar subcarpetas | false |
| `--webp` | Generar solo WebP | ambos formatos |
| `--avif` | Generar solo AVIF | ambos formatos |
| `--force` | Sobreescribir existentes | false |
| `--skip-larger` | Descartar outputs que pesen ≥ al original | false |
| `-h, --help` | Mostrar ayuda | - |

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

- **Calidad recomendada:** 80 para uso general; **85-90 para capturas de UI con texto** — a q60 el texto se ve borroso y a q90 AVIF suele ganarle a WebP; 60 para fotos grandes donde el peso importa más que el detalle.
- **¿Un output pesa más que el original?** Es normal con JPEGs ya muy comprimidos: recodificar a calidad mayor los engorda. Baja `-q` (60 suele bastar) o usa `--skip-larger` para descartarlos automáticamente.
- Usa `sharp` (libvips): procesamiento nativo rápido, sin comandos externos del sistema.
- Si usas Next.js no necesitas esto manualmente: el componente `<Image>` ya optimiza automáticamente.
