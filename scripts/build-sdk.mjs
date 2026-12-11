import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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
async function writeCjsDeclarations(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) {
      await writeCjsDeclarations(file);
    } else if (entry.isFile() && entry.name.endsWith('.d.ts')) {
      const source = await readFile(file, 'utf8');
      const rewritten = source.replace(
        /(\b(?:from|import)\s*(?:\(\s*)?['"])(\.{1,2}\/[^'"]+)\.js(['"])/g,
        '$1$2.cjs$3',
      );
      await writeFile(file.replace(/\.d\.ts$/, '.d.cts'), rewritten, 'utf8');
    }
  }
}

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
for (const pkg of ['protocol', 'browser', 'react']) {
  const dir = `packages/${pkg}/dist`;
  await cp(`dist/types/${pkg}/src`, dir, { recursive: true });
  await writeCjsDeclarations(dir);
}
await import('./build-ai-docs.mjs');
