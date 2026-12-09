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

const entries = [
  { pkg: 'protocol', files: [['index.ts', 'index']] },
  { pkg: 'browser', files: [['index.ts', 'index'], ['lite.ts', 'lite']] },
  { pkg: 'react', files: [['index.tsx', 'index']] },
];

for (const { pkg, files } of entries) {
  const dir = `packages/${pkg}/dist`;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const external = pkg === 'react'
    ? ['react', 'react/jsx-runtime', '@ihyeon/browser-error-log']
    : ['react', 'react/jsx-runtime'];
  for (const [source, outName] of files) {
    for (const [format, extension] of [['esm', 'js'], ['cjs', 'cjs']]) {
      const result = await build({
        ...base,
        entryPoints: [`packages/${pkg}/src/${source}`],
        outfile: `${dir}/${outName}.${extension}`,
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
        const output = result.outputFiles.find(f => f.path.endsWith('.js')).contents;
        const bytes = gzipSync(output).length;
        const budget = outName === 'lite' ? 8192 : 20480;
        const label = outName === 'lite' ? 'Browser SDK lite' : 'Browser SDK';
        console.log(`${label} raw: ${output.length} bytes, gzip: ${bytes} bytes (budget: ${budget})`);
        if (bytes > budget) throw new Error(`${label} exceeded ${budget} byte gzip budget`);
      }
    }
  }
}
execFileSync('node', ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
for (const pkg of ['protocol', 'browser', 'react']) await cp(`dist/types/${pkg}/src`, `packages/${pkg}/dist`, { recursive: true });
await import('./build-ai-docs.mjs');
