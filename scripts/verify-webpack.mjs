import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'bel-webpack5-'));

const npmExecPath = process.env.npm_execpath;
function runNpm(args, cwd = root, { offline = true } = {}) {
  const fullArgs = [
    ...args,
    ...(offline ? ['--offline'] : []),
    '--update-notifier=false',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--cache', join(scratch, 'npm-cache'),
  ];
  if (npmExecPath && /\.[cm]?js$/i.test(npmExecPath)) {
    return execFileSync(process.execPath, [npmExecPath, ...fullArgs], { cwd, stdio: 'pipe', encoding: 'utf8' });
  }
  return execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', fullArgs, {
    cwd,
    stdio: 'pipe',
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
}

function packTarballs(args, destination) {
  return JSON.parse(runNpm(['pack', ...args, '--json', '--pack-destination', destination]))
    .map(pkg => join(destination, pkg.filename));
}

try {
  const tarDir = process.env.TARBALL_DIR || join(scratch, 'tarballs');
  mkdirSync(tarDir, { recursive: true });
  let protocolTgz;
  let browserTgz;
  let reactTgz;

  if (process.env.TARBALL_DIR) {
    const files = readdirSync(tarDir);
    const find = pattern => {
      const match = files.find(name => pattern.test(name));
      if (!match) throw new Error(`Missing tarball matching ${pattern} in ${tarDir}`);
      return join(tarDir, match);
    };
    protocolTgz = find(/^ihyeon-browser-error-log-protocol-\d+\.\d+\.\d+\.tgz$/);
    browserTgz = find(/^ihyeon-browser-error-log-\d+\.\d+\.\d+\.tgz$/);
    reactTgz = find(/^ihyeon-browser-error-log-react-\d+\.\d+\.\d+\.tgz$/);
  } else {
    [protocolTgz, browserTgz, reactTgz] = packTarballs([
      '--workspace', '@ihyeon/browser-error-log-protocol',
      '--workspace', '@ihyeon/browser-error-log',
      '--workspace', '@ihyeon/browser-error-log-react',
    ], tarDir);
  }

  const peersDir = join(scratch, 'peers');
  mkdirSync(peersDir, { recursive: true });
  const [reactDepTgz] = packTarballs([join(root, 'node_modules', 'react')], peersDir);

  let toolsDir = process.env.WEBPACK_TOOLS_DIR;
  let webpackBin = toolsDir ? join(toolsDir, 'node_modules', '.bin', process.platform === 'win32' ? 'webpack.cmd' : 'webpack') : '';
  if (!toolsDir || !existsSync(webpackBin)) {
    toolsDir = join(scratch, 'webpack-tools');
    mkdirSync(toolsDir, { recursive: true });
    runNpm(['install', '--prefix', toolsDir, 'webpack@5', 'webpack-cli'], root, { offline: false });
    webpackBin = join(toolsDir, 'node_modules', '.bin', process.platform === 'win32' ? 'webpack.cmd' : 'webpack');
  }

  const consumer = join(scratch, 'consumer');
  mkdirSync(consumer, { recursive: true });
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({
    name: 'webpack5-consumer-smoke',
    private: true,
    type: 'module',
  }, null, 2));
  runNpm(['install', protocolTgz, browserTgz, reactTgz, reactDepTgz], consumer, { offline: true });

  // Verify installed React adapter preserves "use client"; directive on both ESM and CJS entries.
  for (const entry of ['dist/index.js', 'dist/index.cjs']) {
    const source = readFileSync(join(consumer, 'node_modules/@ihyeon/browser-error-log-react', entry), 'utf8');
    if (!source.startsWith('"use client";')) {
      throw new Error(`@ihyeon/browser-error-log-react ${entry} must start with "use client";`);
    }
  }

  writeFileSync(join(consumer, 'entry-lite.js'), `
    import { init, formatEventReference } from '@ihyeon/browser-error-log/lite';
    export { init, formatEventReference };
  `);
  writeFileSync(join(consumer, 'entry-lite-react.js'), `
    import { init } from '@ihyeon/browser-error-log/lite';
    import { ErrorBoundary } from '@ihyeon/browser-error-log-react';
    export { init, ErrorBoundary };
  `);
  writeFileSync(join(consumer, 'entry-react-only.js'), `
    export { ErrorBoundary } from '@ihyeon/browser-error-log-react';
  `);
  writeFileSync(join(consumer, 'entry-full-react.js'), `
    import { init } from '@ihyeon/browser-error-log';
    import { ErrorBoundary } from '@ihyeon/browser-error-log-react';
    export { init, ErrorBoundary };
  `);

  writeFileSync(join(consumer, 'webpack.config.mjs'), `
    import { resolve } from 'node:path';
    const base = {
      mode: 'production',
      target: 'web',
      devtool: false,
      experiments: { outputModule: true },
      optimization: { usedExports: true, sideEffects: true, minimize: true },
      externalsType: 'module',
      externals: {
        react: 'react',
        'react/jsx-runtime': 'react/jsx-runtime',
      },
    };
    export default [
      {
        ...base,
        name: 'lite',
        entry: './entry-lite.js',
        output: { path: resolve('dist'), filename: 'lite.bundle.js', library: { type: 'module' } },
      },
      {
        ...base,
        name: 'lite-react',
        entry: './entry-lite-react.js',
        output: { path: resolve('dist'), filename: 'lite-react.bundle.js', library: { type: 'module' } },
      },
      {
        ...base,
        name: 'react-only',
        entry: './entry-react-only.js',
        optimization: { usedExports: true, sideEffects: true, minimize: false, concatenateModules: false },
        output: { path: resolve('dist'), filename: 'react-only.bundle.js', library: { type: 'module' } },
      },
      {
        ...base,
        name: 'full-react',
        entry: './entry-full-react.js',
        output: { path: resolve('dist'), filename: 'full-react.bundle.js', library: { type: 'module' } },
      },
    ];
  `);

  const statsJson = execFileSync(webpackBin, ['--config', 'webpack.config.mjs', '--json'], {
    cwd: consumer,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    shell: process.platform === 'win32',
  });
  const stats = JSON.parse(statsJson);
  for (const child of stats.children ?? [stats]) {
    if (child.errors?.length) {
      throw new Error(`Webpack build "${child.name}" failed: ${JSON.stringify(child.errors, null, 2)}`);
    }
    if (child.warnings?.length) {
      throw new Error(`Webpack build "${child.name}" emitted warnings: ${JSON.stringify(child.warnings, null, 2)}`);
    }
  }

  const liteBundle = readFileSync(join(consumer, 'dist/lite.bundle.js'), 'utf8');
  const liteGzip = gzipSync(Buffer.from(liteBundle, 'utf8')).length;
  if (liteBundle.length === 0) throw new Error('Webpack lite bundle is empty');
  if (liteGzip > 8192) throw new Error(`Webpack lite bundle exceeded 8192 B gzip budget: ${liteGzip} B`);
  for (const forbidden of ['XMLHttpRequest', 'localStorage', 'invokeGuardedCallbackDev', 'addBreadcrumb', 'captureNavigation', 'captureResourceErrors']) {
    if (liteBundle.includes(forbidden)) {
      throw new Error(`Webpack tree-shaking regression in lite bundle: found ${forbidden}`);
    }
  }

  const liteReactBundle = readFileSync(join(consumer, 'dist/lite-react.bundle.js'), 'utf8');
  for (const forbidden of ['XMLHttpRequest', 'localStorage', 'invokeGuardedCallbackDev']) {
    if (liteReactBundle.includes(forbidden)) {
      throw new Error(`Webpack tree-shaking regression in lite+react bundle: found ${forbidden}`);
    }
  }

  const reactOnlyBundle = readFileSync(join(consumer, 'dist/react-only.bundle.js'), 'utf8');
  if (!reactOnlyBundle.includes('"use client"')) {
    throw new Error('Webpack module output for @ihyeon/browser-error-log-react did not preserve "use client" directive');
  }

  const fullReactBundle = readFileSync(join(consumer, 'dist/full-react.bundle.js'), 'utf8');
  const fullGzip = gzipSync(Buffer.from(fullReactBundle, 'utf8')).length;
  if (fullReactBundle.length === 0) throw new Error('Webpack full+react bundle is empty');

  console.log(
    `Webpack 5 consumer check PASS (webpack ${stats.children?.[0]?.version ?? stats.version}): ` +
    `lite=${Buffer.byteLength(liteBundle)} B raw / ${liteGzip} B gzip, ` +
    `lite+react=${Buffer.byteLength(liteReactBundle)} B raw / ${gzipSync(Buffer.from(liteReactBundle, 'utf8')).length} B gzip, ` +
    `full+react=${Buffer.byteLength(fullReactBundle)} B raw / ${fullGzip} B gzip, ` +
    `"use client" preserved, sideEffects tree-shaking verified.`,
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
