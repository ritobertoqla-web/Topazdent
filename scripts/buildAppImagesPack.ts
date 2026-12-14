import fs from 'node:fs';
import path from 'node:path';

const rootDir = path.resolve(import.meta.dirname, '..');
const publicDir = path.join(rootDir, 'public');
const downloadsDir = path.join(publicDir, 'downloads');
const zipOutPath = path.join(downloadsDir, 'app-images-pack.zip');
const htmlOutPath = path.join(downloadsDir, 'app-images-all.html');

interface ImageEntry {
  archiveName: string;
  mimeType: string;
  data: Buffer;
}

const IMAGE_EXT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

function collectAppImages(): ImageEntry[] {
  const entries: ImageEntry[] = [];
  const seen = new Set<string>();

  const pushFile = (absPath: string, archiveName: string) => {
    if (!fs.existsSync(absPath)) return;
    const ext = path.extname(absPath).toLowerCase();
    const mimeType = IMAGE_EXT_MIME[ext];
    if (!mimeType) return;
    if (seen.has(archiveName)) return;
    seen.add(archiveName);
    entries.push({
      archiveName,
      mimeType,
      data: fs.readFileSync(absPath),
    });
  };

  for (const rootIcon of [
    'apple-touch-icon.png',
    'pwa-192x192.png',
    'pwa-512x512.png',
    'pwa-maskable-512x512.png',
  ]) {
    pushFile(path.join(publicDir, rootIcon), `icons/${rootIcon}`);
  }

  const assetsDir = path.join(publicDir, 'assets', 'aistudio');
  if (fs.existsSync(assetsDir)) {
    for (const file of fs.readdirSync(assetsDir).sort()) {
      pushFile(path.join(assetsDir, file), `screenshots/${file}`);
    }
  }

  return entries;
}

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Builds a clean uncompressed PKZIP (Store method 0) compatible with iOS Files, Android, macOS, and Windows. */
function buildZipArchive(entries: ImageEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.archiveName, 'utf8');
    const data = entry.data;
    const sum = crc32(data);

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(0, 8); // Compression: 0 (STORE)
    localHeader.writeUInt16LE(0, 10); // Mod time
    localHeader.writeUInt16LE(0x5421, 12); // Mod date
    localHeader.writeUInt32LE(sum, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, data);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory signature
    centralHeader.writeUInt16LE(20, 4); // Version made by
    centralHeader.writeUInt16LE(20, 6); // Version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(0, 10); // Compression: 0 (STORE)
    centralHeader.writeUInt16LE(0, 12); // Mod time
    centralHeader.writeUInt16LE(0x5421, 14); // Mod date
    centralHeader.writeUInt32LE(sum, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildOfflineImagesHtml(entries: ImageEntry[]): string {
  const cards = entries
    .map((entry) => {
      const dataUrl = `data:${entry.mimeType};base64,${entry.data.toString('base64')}`;
      const fileBase = path.basename(entry.archiveName);
      const sizeKb = Math.max(1, Math.round(entry.data.length / 1024));
      return `
        <article class="card">
          <div class="preview-wrap">
            <img src="${dataUrl}" alt="${escapeHtml(fileBase)}" loading="lazy" />
          </div>
          <div class="meta">
            <div class="title" dir="ltr">${escapeHtml(entry.archiveName)}</div>
            <div class="sub" dir="ltr">${sizeKb} KB · ${escapeHtml(entry.mimeType)}</div>
            <a class="dl" href="${dataUrl}" download="${escapeHtml(fileBase)}">تنزيل الصورة · Download</a>
          </div>
        </article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>topazedent.hup — جميع صور وأيقونات التطبيق</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      background: #09090b;
      color: #f4f4f5;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .wrap { max-width: 1120px; margin: 0 auto; }
    header { margin-bottom: 24px; border-bottom: 1px solid #27272a; padding-bottom: 16px; }
    h1 { margin: 0 0 8px; font-size: 22px; color: #fbbf24; }
    p { margin: 0; font-size: 14px; color: #a1a1aa; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
      gap: 16px;
    }
    .card {
      background: #111114;
      border: 1px solid #27272a;
      border-radius: 14px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .preview-wrap {
      background: #050507;
      height: 210px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
    }
    .preview-wrap img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      border-radius: 8px;
    }
    .meta { padding: 14px; display: flex; flex-direction: column; gap: 8px; }
    .title { font-family: monospace; font-size: 12px; color: #f4f4f5; word-break: break-all; }
    .sub { font-family: monospace; font-size: 11px; color: #a1a1aa; }
    .dl {
      display: inline-block;
      text-align: center;
      text-decoration: none;
      background: #f59e0b;
      color: #09090b;
      font-weight: 700;
      font-size: 12px;
      padding: 9px 12px;
      border-radius: 8px;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>topazedent.hup — جميع صور وأيقونات التطبيق (${entries.length} ملفاً)</h1>
      <p>ملف HTML متكامل يعمل بدون إنترنت ويحتوي على كل أيقونات وصور الاستوديو بجودتها الكاملة.</p>
    </header>
    <section class="grid">${cards}</section>
  </div>
</body>
</html>
`;
}

function main() {
  const entries = collectAppImages();
  if (entries.length === 0) {
    throw new Error('No app images found to bundle.');
  }
  fs.mkdirSync(downloadsDir, { recursive: true });
  const zipBuf = buildZipArchive(entries);
  fs.writeFileSync(zipOutPath, zipBuf);

  const html = buildOfflineImagesHtml(entries);
  fs.writeFileSync(htmlOutPath, html, 'utf8');

  console.log(
    `Bundled ${entries.length} app images -> ${zipOutPath} (${Math.round(zipBuf.length / 1024)} KB) & ${htmlOutPath} (${Math.round(Buffer.byteLength(html) / 1024)} KB)`,
  );
}

main();
