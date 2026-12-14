import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

const rootDir = path.resolve(import.meta.dirname, '..');
const tempOutDir = path.join(rootDir, '.singlefile-dist');
const finalHtmlPath = path.join(rootDir, 'public', 'topazedent-studio-standalone.html');

const FALLBACK_SVG_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#09090B"/><rect x="8" y="8" width="112" height="112" rx="22" fill="none" stroke="#F59E0B" stroke-width="6"/><path d="M36 42h56v12H70v38H58V54H36z" fill="#F59E0B"/></svg>',
  );

function loadPngDataUrl(relPublicPath: string): string {
  const fullPath = path.join(rootDir, 'public', relPublicPath);
  if (!fs.existsSync(fullPath)) return FALLBACK_SVG_ICON;
  const b64 = fs.readFileSync(fullPath).toString('base64');
  return `data:image/png;base64,${b64}`;
}

async function buildSingleFileHtml() {
  if (fs.existsSync(tempOutDir)) {
    fs.rmSync(tempOutDir, { recursive: true, force: true });
  }

  await build({
    root: rootDir,
    configFile: false,
    publicDir: false,
    base: './',
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': rootDir,
      },
    },
    build: {
      outDir: tempOutDir,
      emptyOutDir: true,
      cssCodeSplit: false,
      assetsInlineLimit: 100_000_000,
      sourcemap: false,
      rolldownOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  const distHtmlPath = path.join(tempOutDir, 'index.html');
  if (!fs.existsSync(distHtmlPath)) {
    throw new Error(`Expected built HTML at ${distHtmlPath}`);
  }

  let html = fs.readFileSync(distHtmlPath, 'utf8');

  const pwa192DataUrl = loadPngDataUrl('pwa-192x192.png');
  const appleTouchDataUrl = loadPngDataUrl('apple-touch-icon.png');

  // Embed full inline Web App Manifest so even standalone single-file HTML carries PWA metadata
  const embeddedManifest = {
    id: './',
    name: 'topazedent.hup — 8K Video Enhancement Studio',
    short_name: 'topazedent',
    description: 'Manual cinema-grade video enhancement up to 8K for Android and PC.',
    theme_color: '#09090B',
    background_color: '#09090B',
    display: 'standalone',
    start_url: './',
    scope: './',
    icons: [
      {
        src: pwa192DataUrl,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
    ],
  };
  const embeddedManifestHref =
    'data:application/manifest+json;charset=utf-8,' +
    encodeURIComponent(JSON.stringify(embeddedManifest));

  html = html.replace(
    /<link[^>]*rel=["']manifest["'][^>]*>/gi,
    `<link rel="manifest" href="${embeddedManifestHref}" />`,
  );
  html = html.replace(/href=["']\.?\/apple-touch-icon\.png["']/gi, `href="${appleTouchDataUrl}"`);
  html = html.replace(/href=["']\.?\/pwa-192x192\.png["']/gi, `href="${pwa192DataUrl}"`);

  // Inline all <link rel="stylesheet" ... href="...">
  html = html.replace(
    /<link\s+[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (fullMatch, href) => {
      const relPath = href.replace(/^\.\//, '').replace(/^\//, '');
      const absCss = path.join(tempOutDir, relPath);
      if (!fs.existsSync(absCss)) return fullMatch;
      const css = fs.readFileSync(absCss, 'utf8').replace(/<\/style/gi, '<\\/style');
      return `<style>\n${css}\n</style>`;
    },
  );

  // Clean any modulepreload links for scripts we inline
  html = html.replace(/<link\s+[^>]*rel=["']modulepreload["'][^>]*>\s*/gi, '');

  // Inline all <script ... src="..."></script>
  html = html.replace(
    /<script([^>]*)\ssrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (fullMatch, preAttrs, src, postAttrs) => {
      if (/^https?:\/\//i.test(src)) return fullMatch;
      const relPath = src.replace(/^\.\//, '').replace(/^\//, '');
      const absJs = path.join(tempOutDir, relPath);
      if (!fs.existsSync(absJs)) return fullMatch;
      const js = fs.readFileSync(absJs, 'utf8').replace(/<\/script/gi, '<\\/script');
      const attrs = `${preAttrs}${postAttrs}`.replace(/\s+crossorigin(?:=["'][^"']*["'])?/gi, '').trim();
      return `<script${attrs ? ` ${attrs}` : ''}>\n${js}\n</script>`;
    },
  );

  // Add standalone single-file identifier meta
  html = html.replace(
    '</head>',
    '    <meta name="x-topazedent-bundle" content="standalone-single-file" />\n  </head>',
  );

  fs.mkdirSync(path.dirname(finalHtmlPath), { recursive: true });
  fs.writeFileSync(finalHtmlPath, html, 'utf8');

  const sizeKb = Math.round(Buffer.byteLength(html, 'utf8') / 1024);
  console.log(`Built standalone single-file HTML: ${finalHtmlPath} (${sizeKb} KB)`);

  fs.rmSync(tempOutDir, { recursive: true, force: true });
}

buildSingleFileHtml().catch((err) => {
  console.error('Failed to build standalone single-file HTML:', err);
  process.exit(1);
});
