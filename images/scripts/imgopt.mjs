#!/usr/bin/env node

import { readdirSync, statSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { resolve, basename, dirname, join, extname } from 'node:path';
import sharp from 'sharp';

const VALID_EXTENSIONS = ['.png', '.jpg', '.jpeg'];

const CONCURRENCY = 4;

async function runPool(items, limit, worker) {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      await worker(items[index++]);
    }
  });
  await Promise.all(runners);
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
    quality: 80,
    recursive: false,
    formats: ['webp', 'avif'],
    force: false,
    files: [],
    help: false,
    widths: null,
    skipLarger: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '-q' || arg === '--quality') {
      const q = parseInt(args[++i], 10);
      opts.quality = Number.isNaN(q) ? 80 : Math.min(100, Math.max(1, q));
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

Options:
  -q, --quality <n>    Quality (1-100). Default: 80
  -w, --widths <list>  Responsive widths, comma separated. Resized copies get a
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

async function optimizeImage(inputPath, format, quality, force, width = null, inputSize = 0, skipLarger = false) {
  const outputPath = getOutputPath(inputPath, format, width);

  if (existsSync(outputPath) && !force) {
    return { skipped: true };
  }

  let pipeline = sharp(inputPath);

  if (width) {
    pipeline = pipeline.resize({ width });
  }

  if (format === 'webp') {
    pipeline = pipeline.webp({ quality, effort: 4 });
  } else if (format === 'avif') {
    pipeline = pipeline.avif({ quality, effort: 4, chromaSubsampling: '4:2:0' });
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

  const resultsByImage = new Map();
  const tasks = [];

  for (const imagePath of allImages) {
    const inputSize = statSync(imagePath).size;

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

    resultsByImage.set(imagePath, { inputPath: imagePath, inputSize, outputs: {} });

    for (const width of variants) {
      for (const format of opts.formats) {
        tasks.push({ imagePath, width, format });
      }
    }
  }

  await runPool(tasks, CONCURRENCY, async ({ imagePath, width, format }) => {
    const entry = resultsByImage.get(imagePath);
    const label = width == null ? 'full' : String(width);
    const tag = width == null ? basename(imagePath) : `${basename(imagePath)} [${label}w]`;

    try {
      const result = await optimizeImage(
        imagePath,
        format,
        opts.quality,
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
