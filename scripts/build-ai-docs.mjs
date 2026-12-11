import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoBase = 'https://github.com/hyeonse-swing/browser-error-log';
const benchmarkReportUrl = `${repoBase}/blob/main/docs/preset-performance-2026-11-17.ko.md`;
const benchmarkDataUrl = `${repoBase}/tree/main/docs/benchmarks/2026-11-17-presets`;
const repositorySkillUrl = `${repoBase}/tree/main/skills/browser-error-log`;
const fullSources = ['skills/browser-error-log', 'docs/ai.md', 'llms.txt'];

async function filesUnder(dir) {
  const paths = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) paths.push(...await filesUnder(path));
    else if (entry.isFile()) paths.push(path);
    else throw new Error(`AI bundle source must be a regular file: ${path}`);
  }
  return paths.sort();
}

function pointerLlms(pkgName) {
  const localNote = pkgName === '@ihyeon/browser-error-log-react'
    ? 'The full portable skill is shipped in the direct dependency `@ihyeon/browser-error-log` under `node_modules/@ihyeon/browser-error-log/ai/`.'
    : 'The full portable skill is shipped in `@ihyeon/browser-error-log` (`ai/skills/browser-error-log/`) and in the GitHub repository.';
  return `# ${pkgName}

Self-hostable browser error collection. Read the installed package version and declarations before integration.

${localNote}

- [AI integration guide (GitHub)](${repoBase}/blob/main/docs/ai.md): local skill setup and evidence locations.
- [Portable integration skill (GitHub)](${repoBase}/blob/main/skills/browser-error-log/SKILL.md): browser, React and collector workflows.
- [Browser integration reference (GitHub)](${repoBase}/blob/main/skills/browser-error-log/references/integration.md): presets, lifecycle and verification.
- [Collector contract (GitHub)](${repoBase}/blob/main/skills/browser-error-log/references/collector.md): batch acknowledgement and protocol boundaries.
- [Preset performance report (GitHub)](${benchmarkReportUrl}): synthetic 0.2.13 CPU, heap, RSS and payload measurements.
- [@ihyeon QA Suite compatibility hub](https://qa.hyeonse.dev/): standalone usage and optional package pairing across all seven \`@ihyeon\` npm packages.
`;
}

for (const name of ['browser', 'react', 'protocol']) {
  const pkg = JSON.parse(await readFile(resolve(root, `packages/${name}/package.json`), 'utf8'));
  const destination = resolve(root, `packages/${name}/ai`);
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });

  if (name === 'browser') {
    for (const source of fullSources) {
      await mkdir(dirname(resolve(destination, source)), { recursive: true });
      await cp(resolve(root, source), resolve(destination, source), { recursive: true });
    }
    const files = {};
    const entries = (await filesUnder(destination))
      .map(file => [relative(destination, file).replaceAll('\\', '/'), file])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    for (const [key, file] of entries) {
      files[key] = createHash('sha256').update(await readFile(file)).digest('hex');
    }
    await writeFile(resolve(destination, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      bundle: 'full',
      package: { name: pkg.name, version: pkg.version },
      benchmarkSdkVersion: '0.2.13',
      benchmarkReportUrl,
      benchmarkDataUrl,
      files,
    }, null, 2) + '\n');
  } else {
    const llmsContent = pointerLlms(pkg.name);
    await writeFile(resolve(destination, 'llms.txt'), llmsContent);
    const files = {
      'llms.txt': createHash('sha256').update(llmsContent, 'utf8').digest('hex'),
    };
    await writeFile(resolve(destination, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      bundle: 'pointer',
      package: { name: pkg.name, version: pkg.version },
      fullSkillPackage: '@ihyeon/browser-error-log',
      repositorySkillUrl,
      benchmarkSdkVersion: '0.2.13',
      benchmarkReportUrl,
      files,
    }, null, 2) + '\n');
  }
}
console.log('Portable AI skill prepared in @ihyeon/browser-error-log and compact pointers prepared in React/Protocol packages.');
