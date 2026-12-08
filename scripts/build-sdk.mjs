import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const tsconfig = JSON.parse(await readFile('tsconfig.json', 'utf8'));
const tsconfigRaw = JSON.stringify({
  ...tsconfig,
  compilerOptions: { ...tsconfig.compilerOptions, useDefineForClassFields: false },
});
const base = {
  bundle: true,
  platform: 'browser',
  target: ['es2020'],
  sourcemap: false,
  minify: true,
  tsconfigRaw,
  logLevel: 'warning',
};

await rm('dist/types', { recursive: true, force: true });

for (const [pkg, source] of [['protocol', 'index.ts'], ['browser', 'index.ts'], ['react', 'index.tsx']]) {
  const dir = `packages/${pkg}/dist`;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const external = pkg === 'react'
    ? ['react', 'react/jsx-runtime', '@ihyeon/browser-error-log']
    : ['react', 'react/jsx-runtime'];
  for (const [format, extension] of [['esm', 'js'], ['cjs', 'cjs']]) {
    const result = await build({
      ...base,
      entryPoints: [`packages/${pkg}/src/${source}`],
      outfile: `${dir}/index.${extension}`,
      format,
      external,
      metafile: true,
      write: false,
    });
    for (const file of result.outputFiles) {
      let contents = file.contents;
      if (pkg === 'react') {
        const text = Buffer.from(contents).toString('utf8');
        const normalized = format === 'cjs'
          ? text.replace(/^(?:"use strict";)?(?:"use client";)?/, '"use client";"use strict";')
          : text.replace(/^(?:"use client";)?/, '"use client";');
        contents = Buffer.from(normalized, 'utf8');
      }
      await writeFile(file.path, contents);
    }
    if (pkg === 'browser' && format === 'esm') {
      const bytes = gzipSync(result.outputFiles.find(f => f.path.endsWith('.js')).contents).length;
      console.log(`Browser SDK gzip: ${bytes} bytes (budget: 20480)`);
      if (bytes > 20480) throw new Error('Browser SDK exceeded 20 KiB gzip budget');
    }
  }
}
execFileSync('node', ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
for (const pkg of ['protocol', 'browser', 'react']) await cp(`dist/types/${pkg}/src`, `packages/${pkg}/dist`, { recursive: true });
await import('./build-ai-docs.mjs');
