#!/usr/bin/env node

import { readdirSync, statSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { resolve, basename, dirname, join, extname } from 'node:path';
import sharp from 'sharp';

const VALID_EXTENSIONS = ['.png', '.jpg', '.jpeg'];

const DEFAULT_QUALITY = 80;
const AVIF_QUALITY_OFFSET = 5;
const DEFAULT_EFFORT = { webp: 4, avif: 6 };
const MAX_EFFORT = { webp: 6, avif: 9 };
const CHROMA_HIGH_QUALITY_THRESHOLD = 85;

const GRAPHIC_SAMPLE_WIDTH = 128;
const GRAPHIC_MAX_UNIQUE_COLORS = 2048;

const DEFAULT_CONCURRENCY = 4;
const MAX_CONCURRENCY = 16;

async function runPool(items, limit, worker) {
  const results = new Array(items.length);
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const i = index++;
      results[i] = await worker(items[i]);
    }
  });
  await Promise.all(runners);
  return results;
}

function parseWidths(raw) {
  if (raw == null || typeof raw !== 'string') return null;
  const widths = [...new Set(
    raw.split(',')
      .map(part => parseInt(part.trim(), 10))
      .filter(n => !Number.isNaN(n) && n > 0)
  )].sort((a, b) => a - b);
  return widths.length > 0 ? widths : null;
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    quality: DEFAULT_QUALITY,
    recursive: false,
    formats: ['webp', 'avif'],
    force: false,
    files: [],
    help: false,
    widths: null,
    skipLarger: false,
    webpQuality: null,
    avifQuality: null,
    effort: null,
    lossless: false,
    detect: true,
    concurrency: DEFAULT_CONCURRENCY,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '-q' || arg === '--quality') {
      const q = parseInt(args[++i], 10);
      opts.quality = Number.isNaN(q) ? DEFAULT_QUALITY : Math.min(100, Math.max(1, q));
    } else if (arg === '--webp-quality' || arg === '--avif-quality') {
      const q = parseInt(args[++i], 10);
      const parsed = Number.isNaN(q) ? null : Math.min(100, Math.max(1, q));
      if (parsed == null) {
        console.warn(`Warning: ${arg} ignored, expected an integer between 1 and 100`);
      }
      if (arg === '--webp-quality') {
        opts.webpQuality = parsed;
      } else {
        opts.avifQuality = parsed;
      }
    } else if (arg === '--effort') {
      const e = parseInt(args[++i], 10);
      opts.effort = Number.isNaN(e) ? null : Math.min(MAX_EFFORT.avif, Math.max(0, e));
      if (opts.effort == null) {
        console.warn(`Warning: --effort ignored, expected an integer between 0 and ${MAX_EFFORT.avif}`);
      }
    } else if (arg === '--lossless') {
      opts.lossless = true;
    } else if (arg === '--no-detect') {
      opts.detect = false;
    } else if (arg === '--concurrency') {
      const c = parseInt(args[++i], 10);
      opts.concurrency = Number.isNaN(c) ? null : Math.min(MAX_CONCURRENCY, Math.max(1, c));
      if (opts.concurrency == null) {
        console.warn(`Warning: --concurrency ignored, expected an integer between 1 and ${MAX_CONCURRENCY}`);
        opts.concurrency = DEFAULT_CONCURRENCY;
      }
    } else if (arg === '-w' || arg === '--widths') {
      opts.widths = parseWidths(args[++i]);
      if (opts.widths === null) {
        console.warn('Warning: --widths ignored, expected positive integers like 480,768,1200');
      }
    } else if (arg === '-r' || arg === '--recursive') {
      opts.recursive = true;
    } else if (arg === '--webp') {
      opts.formats = ['webp'];
    } else if (arg === '--avif') {
      opts.formats = ['avif'];
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--skip-larger') {
      opts.skipLarger = true;
    } else if (!arg.startsWith('-')) {
      opts.files.push(arg);
    }
  }

  return opts;
}

function showHelp() {
  console.log(`
Usage: imgopt.mjs [options] <path...>

Optimize images to WebP and/or AVIF format.

Examples:
  imgopt.mjs ./assets                    # Optimize all images in assets/
  imgopt.mjs -r ./assets                 # Recursive through subfolders
  imgopt.mjs logo.png banner.jpg         # Specific files
  imgopt.mjs -q 60 -r ./photos           # Custom quality, recursive
  imgopt.mjs -w 480,768,1200,1920 ./photos   # Responsive variants per width
  imgopt.mjs --webp logo.png              # WebP only
  imgopt.mjs --avif banner.jpg            # AVIF only
  imgopt.mjs --lossless logo.png          # Lossless encoding
  imgopt.mjs --no-detect ./photos         # Disable auto graphic detection

Options:
  -q, --quality <n>       Base quality (1-100). Default: 80
      --webp-quality <n>  WebP-specific quality. Default: same as -q
      --avif-quality <n>  AVIF-specific quality. Default: -q minus 5
                          (equal visual quality at a smaller size)
      --effort <n>        Encoder effort 0-9 (WebP caps at 6). Higher
                          compresses better but is slower.
                          Default: WebP 4, AVIF 6
      --concurrency <n>   Parallel jobs (1-16). Default: 4
      --lossless          Force lossless output for every file
      --no-detect         Disable automatic lossless encoding of flat
                          graphics (few unique colors)
  -w, --widths <list>     Responsive widths, comma separated. Resized copies get a
                          -<width>w suffix; full size is always generated too.
                          Widths >= image width are skipped (no upscaling).
  -r, --recursive      Process subfolders
      --webp           WebP only
      --avif           AVIF only
      --force          Overwrite existing outputs
      --skip-larger    Discard outputs that end up >= original size
  -h, --help           Show this help

Output:
  Files are saved to optimized/ folder next to the input, preserving folder structure.
  Original files are never modified.
`);
}

function collectImages(dir, recursive) {
  const images = [];

  let entries;
  try {
    entries = readdirSync(dir);
  } catch (err) {
    console.warn(`Warning: cannot read directory ${dir}: ${err.message}`);
    return images;
  }

  for (const entry of entries) {
    const fullPath = join(dir, entry);

    let stat;
    try {
      stat = statSync(fullPath);
    } catch (err) {
      console.warn(`Warning: cannot stat ${fullPath}: ${err.message}`);
      continue;
    }

    if (stat.isDirectory() && recursive) {
      images.push(...collectImages(fullPath, recursive));
    } else if (stat.isFile() && VALID_EXTENSIONS.includes(extname(entry).toLowerCase())) {
      images.push(fullPath);
    }
  }

  return images;
}

function getOutputPath(inputPath, format, width = null) {
  const name = basename(inputPath, extname(inputPath));
  const suffix = width ? `-${width}w` : '';
  const ext = `.${format}`;
  const optimizedDir = join(dirname(inputPath), 'optimized');
  mkdirSync(optimizedDir, { recursive: true });
  return join(optimizedDir, `${name}${suffix}${ext}`);
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatPercent(original, optimized) {
  if (original === 0) return '0%';
  const delta = +(((1 - optimized / original) * 100).toFixed(1));
  if (delta > 0) return `-${delta}%`;
  if (delta < 0) return `+${-delta}%`;
  return '0%';
}

function resolveFormatParams(opts, isGraphic) {
  const lossless = opts.lossless || isGraphic;
  const webpQuality = opts.webpQuality ?? opts.quality;
  const avifQuality = opts.avifQuality ?? Math.max(1, opts.quality - AVIF_QUALITY_OFFSET);

  return {
    webp: {
      lossless,
      quality: webpQuality,
      effort: Math.min(opts.effort ?? DEFAULT_EFFORT.webp, MAX_EFFORT.webp),
    },
    avif: {
      lossless,
      quality: avifQuality,
      effort: Math.min(opts.effort ?? DEFAULT_EFFORT.avif, MAX_EFFORT.avif),
      chromaSubsampling:
        !lossless && avifQuality >= CHROMA_HIGH_QUALITY_THRESHOLD ? '4:4:4' : '4:2:0',
    },
  };
}

async function detectGraphic(inputPath) {
  try {
    const { data, info } = await sharp(inputPath)
      .resize(GRAPHIC_SAMPLE_WIDTH, GRAPHIC_SAMPLE_WIDTH, { fit: 'inside', withoutEnlargement: true, kernel: sharp.kernel.nearest })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const colors = new Set();
    for (let i = 0; i < data.length; i += info.channels) {
      colors.add(data[i] * 16777216 + data[i + 1] * 65536 + data[i + 2] * 256 + data[i + 3]);
    }
    return colors.size <= GRAPHIC_MAX_UNIQUE_COLORS;
  } catch {
    return false;
  }
}

async function optimizeImage(inputPath, format, params, force, width = null, inputSize = 0, skipLarger = false) {
  const outputPath = getOutputPath(inputPath, format, width);

  if (existsSync(outputPath) && !force) {
    return { skipped: true };
  }

  let pipeline = sharp(inputPath);

  if (width) {
    pipeline = pipeline.resize({ width });
  }

  const fmt = params[format];

  if (format === 'webp') {
    pipeline = pipeline.webp(fmt.lossless
      ? { lossless: true, effort: fmt.effort }
      : { quality: fmt.quality, effort: fmt.effort });
  } else if (format === 'avif') {
    pipeline = pipeline.avif(fmt.lossless
      ? { lossless: true, effort: fmt.effort }
      : {
          quality: fmt.quality,
          effort: fmt.effort,
          chromaSubsampling: fmt.chromaSubsampling,
        });
  }

  await pipeline.toFile(outputPath);
  const outputSize = statSync(outputPath).size;

  if (skipLarger && inputSize > 0 && outputSize >= inputSize) {
    unlinkSync(outputPath);
    return { skippedLarger: true };
  }

  return { skipped: false, outputPath, outputSize };
}

function printResults(results) {
  console.log('\nResults:\n');
  console.log(
    'File'.padEnd(32) +
    'Width'.padEnd(10) +
    'Original'.padEnd(12) +
    'WebP'.padEnd(12) +
    'AVIF'.padEnd(12) +
    'Savings'
  );
  console.log('-'.repeat(88));

  let totalInput = 0;
  let totalWebp = 0;
  let totalAvif = 0;

  for (const result of results) {
    const name = basename(result.inputPath);

    const labels = Object.keys(result.outputs).sort((a, b) => {
      if (a === 'full') return 1;
      if (b === 'full') return -1;
      return Number(a) - Number(b);
    });

    for (const label of labels) {
      const sizes = result.outputs[label];
      const widthLabel = label === 'full' ? 'full' : `${label}w`;
      const original = formatBytes(result.inputSize);

      const webpSize = sizes.webp != null ? formatBytes(sizes.webp) : '-';
      const avifSize = sizes.avif != null ? formatBytes(sizes.avif) : '-';

      const bestSize = Math.min(...Object.values(sizes));
      const savings = formatPercent(result.inputSize, bestSize);

      console.log(
        name.padEnd(32) +
        widthLabel.padEnd(10) +
        original.padEnd(12) +
        webpSize.padEnd(12) +
        avifSize.padEnd(12) +
        savings
      );

      if (sizes.webp != null) totalWebp += sizes.webp;
      if (sizes.avif != null) totalAvif += sizes.avif;
    }

    totalInput += result.inputSize;
  }

  if (totalInput > 0) {
    console.log('-'.repeat(88));
    console.log(
      'TOTAL'.padEnd(42) +
      formatBytes(totalInput).padEnd(12) +
      (totalWebp > 0 ? formatBytes(totalWebp) : '-').padEnd(12) +
      (totalAvif > 0 ? formatBytes(totalAvif) : '-').padEnd(12)
    );
  }
}

async function main() {
  const opts = parseArgs(process.argv);

  if (opts.help || opts.files.length === 0) {
    showHelp();
    return;
  }

  const allImages = [];
  for (const file of opts.files) {
    const filePath = resolve(file);
    if (!existsSync(filePath)) {
      console.warn(`Warning: File not found: ${file}`);
      continue;
    }
    const stat = statSync(filePath);
    if (stat.isDirectory()) {
      allImages.push(...collectImages(filePath, opts.recursive));
    } else if (VALID_EXTENSIONS.includes(extname(filePath).toLowerCase())) {
      allImages.push(filePath);
    } else {
      console.warn(`Warning: Skipping unsupported file: ${file}`);
    }
  }

  if (allImages.length === 0) {
    console.log('No images found to optimize.');
    return;
  }

  console.log(`Optimizing ${allImages.length} image(s)...\n`);

  const preps = await runPool(allImages, opts.concurrency, async (imagePath) => {
    const inputSize = statSync(imagePath).size;

    let isGraphic = false;
    if (opts.detect) {
      isGraphic = await detectGraphic(imagePath);
      if (isGraphic) {
        console.log(`  ${basename(imagePath)} -> graphic detected (<= ${GRAPHIC_MAX_UNIQUE_COLORS} sampled colors), using lossless`);
      }
    }

    let imageWidth = null;
    if (opts.widths) {
      try {
        const meta = await sharp(imagePath).metadata();
        imageWidth = meta.width ?? null;
      } catch {
        imageWidth = null;
      }
      if (imageWidth == null) {
        console.warn(`  Warning: could not read dimensions of ${basename(imagePath)}, skipping responsive variants`);
      }
    }

    const breakpoints = opts.widths && imageWidth != null
      ? opts.widths.filter(w => w < imageWidth)
      : [];
    const variants = [...breakpoints, null];

    return { inputSize, isGraphic, variants };
  });

  const resultsByImage = new Map();
  const tasks = [];

  for (let i = 0; i < allImages.length; i++) {
    const imagePath = allImages[i];
    const { inputSize, isGraphic, variants } = preps[i];
    const formatParams = resolveFormatParams(opts, isGraphic);

    resultsByImage.set(imagePath, { inputPath: imagePath, inputSize, outputs: {} });

    for (const width of variants) {
      for (const format of opts.formats) {
        tasks.push({ imagePath, width, format, formatParams });
      }
    }
  }

  await runPool(tasks, opts.concurrency, async ({ imagePath, width, format, formatParams }) => {
    const entry = resultsByImage.get(imagePath);
    const label = width == null ? 'full' : String(width);
    const tag = width == null ? basename(imagePath) : `${basename(imagePath)} [${label}w]`;

    try {
      const result = await optimizeImage(
        imagePath,
        format,
        formatParams,
        opts.force,
        width,
        entry.inputSize,
        opts.skipLarger
      );
      if (result.skippedLarger) {
        console.log(`  ${tag} -> ${format} skipped (larger than original)`);
      } else if (!result.skipped) {
        entry.outputs[label] ??= {};
        entry.outputs[label][format] = result.outputSize;
        console.log(`  ${tag} -> ${result.outputPath}`);
      } else {
        console.log(`  ${tag} -> ${format} (skipped, exists)`);
      }
    } catch (err) {
      console.error(`  Error processing ${tag}: ${err.message}`);
    }
  });

  const results = [...resultsByImage.values()]
    .filter(entry => Object.keys(entry.outputs).length > 0);

  if (results.length > 0) {
    printResults(results);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
