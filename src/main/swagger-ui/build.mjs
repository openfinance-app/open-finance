import { build } from 'esbuild';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

const [swaggerVersion] = process.argv.slice(2);
const resourceRoot = process.env.SWAGGER_UI_RESOURCE_ROOT;
if (!resourceRoot || !isAbsolute(resourceRoot)) {
  throw new Error('SWAGGER_UI_RESOURCE_ROOT must be an absolute Maven output directory.');
}
const dist = 'node_modules/swagger-ui-dist';
const sourceManifest = JSON.parse(await readFile('node_modules/swagger-ui/package.json', 'utf8'));
const distManifest = JSON.parse(await readFile(join(dist, 'package.json'), 'utf8'));
if (sourceManifest.version !== swaggerVersion || distManifest.version !== swaggerVersion) {
  throw new Error('The Maven and npm Swagger UI versions must match.');
}

const output = join(resourceRoot, 'META-INF/resources/webjars/swagger-ui', swaggerVersion);
await mkdir(output, { recursive: true });

// Springdoc rewrites the upstream initializer with this application's API document URL.
for (const asset of [
  'index.html',
  'index.css',
  'favicon-16x16.png',
  'favicon-32x32.png',
  'oauth2-redirect.html',
  'oauth2-redirect.js',
  'swagger-initializer.js',
  'swagger-ui.css',
  'swagger-ui-standalone-preset.js',
  'swagger-ui-standalone-preset.js.LICENSE.txt',
  'swagger-ui-es-bundle-core.js.LICENSE.txt',
  'LICENSE',
  'NOTICE',
]) {
  await copyFile(join(dist, asset), join(output, asset));
}

// The browser ESM entry imports DOMPurify. The upstream standalone bundles vendor an older copy.
const bundle = await build({
  stdin: {
    contents: "import SwaggerUI from 'swagger-ui'; window.SwaggerUIBundle = SwaggerUI;",
    resolveDir: process.cwd(),
  },
  platform: 'browser',
  bundle: true,
  minify: true,
  legalComments: 'eof',
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: join(output, 'swagger-ui-bundle.js'),
  metafile: true,
});
if (!Object.keys(bundle.metafile.inputs).includes('node_modules/dompurify/dist/purify.es.mjs')) {
  throw new Error('Swagger UI must use the lockfile version of DOMPurify.');
}
