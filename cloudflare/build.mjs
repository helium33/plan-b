import { build as viteBuild, loadEnv } from 'vite';
import { build } from 'esbuild';
import { copyFile, writeFile } from 'node:fs/promises';

// Workers Static Assets must not expose the server module as a downloadable file.
const workers = process.argv.includes('--workers');
const outDir = workers ? 'dist-worker/public' : 'dist';
const env = loadEnv('production', process.cwd(), 'VITE_');
for (const name of ['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'STORAGE_BUCKET', 'MESSAGING_SENDER_ID', 'APP_ID']) {
  if (!env['VITE_FIREBASE_' + name]?.trim()) throw new Error('Missing VITE_FIREBASE_' + name);
}
if (env.VITE_USE_SAMPLE_CATALOGUE === 'true' || env.VITE_USE_FIREBASE_EMULATORS === 'true') {
  throw new Error('Cloudflare production builds require the live catalogue and Firebase.');
}

await viteBuild({
  build: { outDir },
  define: {
    'import.meta.env.VITE_ORDER_ALERT_PATH': JSON.stringify('/api/order-alert'),
    'import.meta.env.VITE_POS_CREDIT_PATH': JSON.stringify('/api/pos-credit'),
  },
});
// Pages advanced mode accepts a bundled ES module in both Git builds and direct uploads.
await build({
  entryPoints: ['cloudflare/worker.mjs'],
  outfile: workers ? 'dist-worker/server.mjs' : 'dist/_worker.js',
  format: 'esm',
  target: 'es2022',
  bundle: true,
  minify: true,
  define: { __FIREBASE_PROJECT_ID__: JSON.stringify(env.VITE_FIREBASE_PROJECT_ID) },
});
await copyFile('cloudflare/_headers', outDir + '/_headers');
// Workers uses the assets configuration in workers.jsonc instead.
if (!workers) {
  await writeFile('dist/_routes.json', JSON.stringify({ version: 1, include: ['/api/*'], exclude: [] }));
}
