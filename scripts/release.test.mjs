import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  PACKAGES, LEGACY_PACKAGE_NAMES, assertTarballsMatchManifest, assertVersions, decideRelease,
  isReleaseRelevantPath, isStalePush, nextPatch, nextVersion, readTagManifest,
  rejectUnappliedManualBump, selectReleaseBump, setVersion, manifestPackageNames,
} from './release-common.mjs';
import {
  lookupExactVersion, releaseAdvanceState, releaseRegistryState, waitForRegistryPackage,
} from './release-registry.mjs';
import { isSuccessfulTaggedPublishRun, verifiedPublishAttempt } from './release-github.mjs';
import { buildGithubReleaseNotes, ensureGithubRelease } from './release-github-release.mjs';
import { retryRegistryInstall } from './release-install.mjs';

const expectedPackages = PACKAGES.map(pkg => pkg.name);
const installError = (stderr, message = 'npm install failed', stdout = '') =>
  Object.assign(new Error(message), { stderr: Buffer.from(stderr), stdout: Buffer.from(stdout) });
const targetError = spec => installError(`npm error code ETARGET\nnpm error notarget No matching version found for ${spec}.\n`);
const notFoundError = spec => installError(`npm error code E404\nnpm error 404  '${spec}' is not in this registry.\n`);
const tarballNotFoundError = (name, version = '0.1.6', host = 'registry.npmjs.org') => {
  const url = `https://${host}/${name}/-/${name.split('/').pop()}-${version}.tgz`;
  return installError(`npm error code E404\n` +
    `npm error 404 Not Found - GET ${url} - Not found\n` +
    `npm error 404\n` +
    `npm error 404  The requested resource '${name}@${url}' could not be found or you do not have permission to access it.\n` +
    `npm error 404\n` +
    `npm error 404 Note that you can also install from a\n` +
    `npm error 404 tarball, folder, http url, or git url.\n` +
    `npm error A complete log of this run can be found in: /tmp/npm-debug.log\n`);
};

test('fresh consumer install retries exact missing direct or transitive release packages', async () => {
  for (const failure of [
    targetError('@ihyeon/browser-error-log-react@0.1.6'),
    notFoundError('@ihyeon/browser-error-log-react@0.1.6'),
    tarballNotFoundError('@ihyeon/browser-error-log'),
    targetError('@ihyeon/browser-error-log-protocol@0.1.6'),
    installError(`npm error code ETARGET\nnpm error notarget No matching version found for @ihyeon/browser-error-log-react@0.1.6.\n` +
      `npm error notarget In most cases you or one of your dependencies are requesting\n` +
      `npm error notarget a package version that doesn't exist.\n` +
      `npm error A complete log of this run can be found in: /tmp/npm-debug.log\n`),
    installError(`npm error code ETARGET\nnpm error notarget No matching version found for @ihyeon/browser-error-log-react@0.1.6.\n` +
      `npm error notarget In most cases you or one of your dependencies are requesting a package version that doesn't exist.\n` +
      `npm error A complete log of this run can be found in: /tmp/npm-debug.log\n`),
    installError(`npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/pkg - Not found\n` +
      `npm error 404\nnpm error 404  '@ihyeon/browser-error-log-react@0.1.6' is not in this registry.\n` +
      `npm error 404 Note that you can also install from a\n` +
      `npm error 404 tarball, folder, http url, or git url.\n`),
  ]) {
    const sleeps = [];
    let installs = 0;
    const result = await retryRegistryInstall({ expectedPackages, version: '0.1.6',
      install: () => { if (++installs === 1) throw failure; return 'installed'; },
      sleep: async ms => { sleeps.push(ms); },
    });
    assert.equal(result, 'installed');
    assert.equal(installs, 2);
    assert.deepEqual(sleeps, [5000]);
  }
});

test('fresh consumer install fails immediately for unrelated or malformed npm failures', async () => {
  const failures = [
    targetError('@ihyeon/browser-error-log-react@0.1.60'),
    targetError('@ihyeon/browser-error-log-react-extra@0.1.6'),
    targetError('react@0.1.6'),
    targetError('@types/react@0.1.6'),
    targetError('csstype@0.1.6'),
    installError('npm error code ETARGET\nnpm error notarget No matching version found for react@0.1.6.\n',
      'npm install @ihyeon/browser-error-log-react@0.1.6'),
    installError('npm error code ETARGET\nnpm error notarget No matching version found for react@0.1.6.\n',
      'npm install failed', 'npm error notarget No matching version found for @ihyeon/browser-error-log-react@0.1.6.'),
    installError('npm error code ETARGET\nnpm warn @ihyeon/browser-error-log-react@0.1.6\n'),
    installError('npm error notarget No matching version found for @ihyeon/browser-error-log-react@0.1.6.\n'),
    installError('npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/react\n'),
    tarballNotFoundError('@ihyeon/browser-error-log', '0.1.60'),
    tarballNotFoundError('@ihyeon/browser-error-log-extra'),
    tarballNotFoundError('@ihyeon/browser-error-log', '0.1.6', 'example.test'),
    installError(`npm error code E404\n` +
      `npm error 404 Not Found - GET https://registry.npmjs.org/@ihyeon/browser-error-log/-/browser-error-log-0.1.6.tgz - Not found\n` +
      `npm error 404  The requested resource '@ihyeon/browser-error-log@https://registry.npmjs.org/react/-/react-0.1.6.tgz' could not be found or you do not have permission to access it.\n`),
    ...['network request failed: getaddrinfo ENOTFOUND registry.npmjs.org',
      'auth authentication required', 'integrity checksum failed'].map(detail =>
      installError(`npm error code ETARGET\nnpm error notarget No matching version found for @ihyeon/browser-error-log-react@0.1.6.\nnpm error ${detail}\n`)),
    installError(`npm error code ETARGET\nnpm error notarget No matching version found for @ihyeon/browser-error-log-react@0.1.6.\n` +
      `npm error notarget No matching version found for react@0.1.6.\n`),
    installError(`npm error code E404\nnpm error 404  '@ihyeon/browser-error-log-react@0.1.6' is not in this registry.\n` +
      `npm error 404  'react@0.1.6' is not in this registry.\n`),
    ...['E401', 'E403', 'ENEEDAUTH', 'EOTP', 'ENOTFOUND', 'ETIMEDOUT', 'EINTEGRITY', 'E500'].map(code =>
      installError(`npm error code ${code}\nnpm error notarget No matching version found for @ihyeon/browser-error-log-react@0.1.6.\n`)),
  ];
  for (const failure of failures) {
    let installs = 0;
    let sleeps = 0;
    await assert.rejects(retryRegistryInstall({ expectedPackages, version: '0.1.6',
      install: () => { installs++; throw failure; }, sleep: async () => { sleeps++; },
    }), error => error === failure);
    assert.equal(installs, 1);
    assert.equal(sleeps, 0);
  }
});

test('fresh consumer install has a finite wait budget and rethrows the final exact error', async () => {
  const expectedDelays = [5000, 10000, 20000, 30000, ...Array(4).fill(60000)];
  const errors = Array.from({ length: expectedDelays.length + 1 }, () => targetError('@ihyeon/browser-error-log-react@0.1.6'));
  const sleeps = [];
  let installs = 0;
  await assert.rejects(retryRegistryInstall({ expectedPackages, version: '0.1.6',
    install: () => { throw errors[installs++]; }, sleep: async ms => { sleeps.push(ms); },
  }), error => error === errors.at(-1));
  assert.equal(installs, errors.length);
  assert.deepEqual(sleeps, expectedDelays);
  let successInstalls = 0;
  const result = await retryRegistryInstall({ expectedPackages, version: '0.1.6',
    install: () => { successInstalls++; return 'installed'; },
    sleep: async () => { throw Error('success must not sleep'); },
  });
  assert.equal(result, 'installed');
  assert.equal(successInstalls, 1);
});

test('docs-only changes skip; packed package docs and release inputs trigger', () => {
  for (const path of ['README.md', 'docs/releasing.md', 'docs/ko/releasing.md', 'apps/viewer/src/App.tsx',
    'docs/preset-performance-2026-11-17.ko.md', 'docs/benchmarks/2026-11-17-presets/raw.json',
    'scripts/benchmark-sdk-presets.mjs']) {
    assert.equal(isReleaseRelevantPath(path), false, path);
  }
  for (const path of ['packages/browser/src/index.ts', 'packages/react/README.ko.md',
    'scripts/build-sdk.mjs', 'scripts/release-publish.mjs', '.github/workflows/publish.yml',
    'scripts/build-ai-docs.mjs', 'scripts/verify-ai-bundle.mjs', 'docs/ai.md', 'llms.txt',
    'skills/browser-error-log/references/integration.md']) {
    assert.equal(isReleaseRelevantPath(path), true, path);
  }
  assert.equal(decideRelease({ tagExists: false, published: true, paths: ['README.md'] }), 'skip');
  assert.equal(decideRelease({ tagExists: true, published: true, paths: ['packages/browser/src/index.ts'] }), 'bump');
  assert.equal(decideRelease({ tagExists: true, published: false, paths: ['packages/browser/src/index.ts'] }), 'resume');
  assert.equal(decideRelease({ tagExists: true, published: true, paths: ['README.md'], bump: 'minor' }), 'bump');
  assert.equal(decideRelease({ tagExists: true, published: false, paths: ['README.md'], bump: 'major' }), 'resume');
});

test('only manual dispatch may select minor or major; automatic changes remain patch', () => {
  assert.equal(selectReleaseBump('push', 'major'), 'patch');
  assert.equal(selectReleaseBump('workflow_dispatch'), 'patch');
  assert.equal(selectReleaseBump('workflow_dispatch', 'minor'), 'minor');
  assert.equal(selectReleaseBump('workflow_dispatch', 'major'), 'major');
  assert.equal(selectReleaseBump('workflow_dispatch', 'minor', '1'), 'minor');
  assert.equal(selectReleaseBump('workflow_dispatch', 'patch', '2'), 'patch');
  assert.equal(selectReleaseBump('push', 'major', '2'), 'patch');
  for (const bump of ['minor', 'major']) {
    assert.throws(() => selectReleaseBump('workflow_dispatch', bump, '2'),
      /cannot be rerun.*existing publisher.*new workflow_dispatch/);
  }
  assert.throws(() => selectReleaseBump('workflow_dispatch', 'custom'), /Invalid manual release bump/);
  assert.equal(nextVersion('0.1.4', 'minor'), '0.2.0');
  assert.equal(nextVersion('0.1.4', 'major'), '1.0.0');
  assert.equal(nextVersion('0.1.4', 'patch'), '0.1.5');
  assert.throws(() => nextVersion('0.1.4', 'custom'), /Invalid version or bump/);
  assert.doesNotThrow(() => rejectUnappliedManualBump('patch', 'prior release incomplete'));
  for (const bump of ['minor', 'major']) {
    assert.throws(() => rejectUnappliedManualBump(bump, 'prior release incomplete'),
      new RegExp(`Manual ${bump} request was not applied.*rerun`));
    assert.throws(() => rejectUnappliedManualBump(bump, 'main advanced'), /main advanced.*rerun/);
  }
});

test('stale main events cannot reserve a release version', () => {
  assert.equal(isStalePush('push', 'old', 'new', 'new'), true);
  assert.equal(isStalePush('push', 'new', 'new', 'old'), true);
  assert.equal(isStalePush('push', 'new', 'new', 'new'), false);
  assert.equal(isStalePush('workflow_dispatch', 'old', 'new', 'new'), false);
});

test('one patch bump synchronizes manifests, lockfile, pins and runtime literals', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'browser-error-log-version-'));
  const files = [
    'package.json', 'package-lock.json', 'apps/viewer/package.json',
    ...PACKAGES.map(pkg => `${pkg.path}/package.json`),
    'packages/browser/src/index.ts', 'packages/protocol/src/index.ts',
    'packages/protocol/README.md', 'packages/protocol/README.ko.md',
  ];
  for (const file of files) cpSync(file, join(scratch, file), { recursive: true });
  const current = assertVersions(scratch);
  const next = nextPatch(current);
  setVersion(next, scratch);
  assert.equal(assertVersions(scratch), next);
  const browser = JSON.parse(readFileSync(join(scratch, 'packages/browser/package.json')));
  assert.equal(browser.dependencies['@ihyeon/browser-error-log-protocol'], next);
  assert.match(readFileSync(join(scratch, 'packages/protocol/README.md'), 'utf8'),
    new RegExp(`ihyeon-browser-error-log-protocol-${next.replaceAll('.', '\\.')}\\.tgz`));
  assert.throws(() => setVersion(next, scratch), /single patch bump/);
});

test('minor and major bumps synchronize every version location without reusing a patch', () => {
  for (const bump of ['minor', 'major']) {
    const scratch = mkdtempSync(join(tmpdir(), `browser-error-log-${bump}-`));
    for (const file of [
      'package.json', 'package-lock.json', 'apps/viewer/package.json',
      ...PACKAGES.map(pkg => `${pkg.path}/package.json`),
      'packages/browser/src/index.ts', 'packages/protocol/src/index.ts',
      'packages/protocol/README.md', 'packages/protocol/README.ko.md',
    ]) cpSync(file, join(scratch, file), { recursive: true });
    const current = assertVersions(scratch);
    const next = nextVersion(current, bump);
    assert.throws(() => setVersion(next, scratch), /single patch bump/);
    setVersion(next, scratch, bump);
    assert.equal(assertVersions(scratch), next);
    assert.throws(() => setVersion(next, scratch, bump), new RegExp(`single ${bump} bump`));
  }
});

const integrity = 'sha512-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa==';
const manifest = { version: '0.1.3', packages: Object.fromEntries(PACKAGES.map(pkg => [pkg.name, integrity])) };
const metadata = (name, version = '0.1.3', hash = integrity) => ({ name, version, dist: { integrity: hash } });
const response = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('release manifests accept complete scoped or legacy identities and reject mixed sets', () => {
  assert.deepEqual(manifestPackageNames(manifest), PACKAGES.map(pkg => pkg.name));
  const legacy = { ...manifest, packages: Object.fromEntries(LEGACY_PACKAGE_NAMES.map(name => [name, integrity])) };
  assert.deepEqual(manifestPackageNames(legacy), LEGACY_PACKAGE_NAMES);
  for (const packages of [
    {},
    { ...manifest.packages, extra: integrity },
    { ...legacy.packages, [PACKAGES[0].name]: integrity },
    Object.fromEntries(PACKAGES.slice(0, 2).map(pkg => [pkg.name, integrity])),
    { ...manifest.packages, [PACKAGES[0].name]: 'invalid' },
  ]) assert.throws(() => manifestPackageNames({ ...manifest, packages }), /invalid package identity set|no valid integrity/);
});

test('previous unscoped releases verify their original registry identities before advancing', async () => {
  const legacy = { version: '0.1.5', packages: Object.fromEntries(LEGACY_PACKAGE_NAMES.map(name => [name, integrity])) };
  const visited = [];
  const result = await releaseAdvanceState({ tag: 'v0.1.5', manifest: legacy, successfulRun: true,
    fetchImpl: async url => {
      const name = decodeURIComponent(new URL(url).pathname.split('/')[1]);
      visited.push(name);
      return response(200, metadata(name, '0.1.5'));
    } });
  assert.deepEqual(visited, LEGACY_PACKAGE_NAMES);
  assert.deepEqual(result, { ready: true, missing: [] });
  const missing = await releaseRegistryState(legacy, async url => {
    const name = decodeURIComponent(new URL(url).pathname.split('/')[1]);
    return name === 'browser-error-log-react' ? response(404) : response(200, metadata(name, '0.1.5'));
  });
  assert.deepEqual(missing, { missing: ['browser-error-log-react'], complete: false });
});

test('annotated release tag carries the immutable tarball manifest', () => {
  const repo = mkdtempSync(join(tmpdir(), 'browser-error-log-tag-'));
  const command = args => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  command(['init', '-q']);
  command(['config', 'user.name', 'release-test']);
  command(['config', 'user.email', 'release-test@example.invalid']);
  command(['commit', '--allow-empty', '-qm', 'source']);
  command(['tag', '-a', 'v0.1.3', '-m', JSON.stringify(manifest)]);
  const original = process.cwd();
  try {
    process.chdir(repo);
    assert.deepEqual(readTagManifest('v0.1.3'), manifest);
    const legacy = { version: '0.1.5', packages: Object.fromEntries(LEGACY_PACKAGE_NAMES.map(name => [name, integrity])) };
    command(['tag', '-a', 'v0.1.5', '-m', JSON.stringify(legacy)]);
    assert.deepEqual(readTagManifest('v0.1.5'), legacy);
    command(['tag', 'v0.1.4']);
    assert.throws(() => readTagManifest('v0.1.4'), /annotated tag/);
  } finally {
    process.chdir(original);
  }
});

test('only an actual 404 means an exact npm version is absent', async () => {
  assert.equal(await lookupExactVersion('@ihyeon/browser-error-log', '0.1.3', async () => response(404)), null);
  for (const status of [401, 403, 500]) {
    await assert.rejects(lookupExactVersion('@ihyeon/browser-error-log', '0.1.3', async () => response(status)),
      new RegExp(`HTTP ${status}`));
  }
  await assert.rejects(lookupExactVersion('@ihyeon/browser-error-log', '0.1.3', async () => { throw Error('DNS'); }),
    /lookup failed/);
});

test('public registry metadata rejects personal publish paths without exposing the value', async () => {
  const name = '@ihyeon/browser-error-log';
  const macHome = ['', 'Users', 'Fixture User', 'Documents', 'private.tgz'].join('/');
  const linuxHome = ['', 'home', 'fixture', 'private.tgz'].join('/');
  const windowsHome = ['C:', 'Users', 'fixture', 'Downloads', 'private.tgz'].join('\\');
  const cases = [
    ['_resolved', macHome],
    ['_where', linuxHome],
    ['_from', `${name}@file://localhost${encodeURI(macHome)}`],
    ['_resolved', `file:///${windowsHome.replaceAll('\\', '/')}`],
    ['_resolved', windowsHome],
    ['dist.tarball', `file:${encodeURIComponent(linuxHome)}`],
    ['_resolved', ['', 'home', 'runner', 'private.tgz'].join('/')],
  ];
  for (const [field, value] of cases) {
    const data = metadata(name);
    if (field === 'dist.tarball') data.dist.tarball = value;
    else data[field] = value;
    await assert.rejects(lookupExactVersion(name, '0.1.3', async () => response(200, data)), {
      message: `npm registry metadata contains a private publish path in ${field} for ${name}@0.1.3`,
    });
  }
});

test('public registry metadata accepts GitHub-hosted workspace paths and registry URLs', async () => {
  const name = '@ihyeon/browser-error-log';
  const runnerWork = ['', 'home', 'runner', 'work', 'browser-error-log', 'browser-error-log', 'output'].join('/');
  const data = {
    ...metadata(name),
    _resolved: `${runnerWork}/browser-error-log.tgz`,
    _where: runnerWork,
    _from: `file:${runnerWork}/browser-error-log.tgz`,
  };
  data.dist.tarball = 'https://registry.npmjs.org/@ihyeon/browser-error-log/-/browser-error-log-0.1.3.tgz';
  assert.equal(await lookupExactVersion(name, '0.1.3', async () => response(200, data)), data);
});

test('invalid public registry JSON is reported without echoing the response', async () => {
  const name = '@ihyeon/browser-error-log';
  await assert.rejects(lookupExactVersion(name, '0.1.3', async () => ({
    status: 200,
    ok: true,
    json: async () => { throw new SyntaxError('contains private response text'); },
  })), error => error.message === `npm registry returned invalid metadata for ${name}@0.1.3` && !('cause' in error));
});

test('partial release resumes exact missing package; integrity mismatch fails before publishing', async () => {
  const partial = await releaseRegistryState(manifest, async url => {
    const name = decodeURIComponent(new URL(url).pathname.split('/')[1]);
    return name === '@ihyeon/browser-error-log' ? response(404) : response(200, metadata(name));
  });
  assert.deepEqual(partial, { missing: ['@ihyeon/browser-error-log'], complete: false });
  await assert.rejects(releaseRegistryState(manifest, async url => {
    const name = decodeURIComponent(new URL(url).pathname.split('/')[1]);
    return response(200, metadata(name, '0.1.3', 'sha512-wrong'));
  }), /integrity mismatch/);
  assert.throws(() => assertTarballsMatchManifest({
    ...Object.fromEntries(PACKAGES.map(pkg => [pkg.name, { integrity }])),
    '@ihyeon/browser-error-log': { integrity: 'sha512-wrong' },
  }, manifest), /immutable release tag/);
});

test('publisher follow-up advances only the current tag after every registry digest matches', async () => {
  const complete = async url => {
    const name = decodeURIComponent(new URL(url).pathname.split('/')[1]);
    return response(200, metadata(name));
  };
  const input = { tag: 'v0.1.3', manifest, successfulRun: false,
    eventName: 'workflow_dispatch', inputTag: 'v0.1.3', verifiedAttempt: true, fetchImpl: complete };
  assert.deepEqual(await releaseAdvanceState(input), { ready: true, missing: [] });
  assert.deepEqual(await releaseAdvanceState({ ...input, successfulRun: true, inputTag: null }),
    { ready: true, missing: [] });

  const noFetch = async () => { throw Error('registry should not be queried without release proof'); };
  for (const changed of [
    { inputTag: 'v0.1.2' },
    { inputTag: null },
    { eventName: 'push' },
    { verifiedAttempt: false },
    { tag: 'v0.1.4', manifest: { ...manifest, version: '0.1.4' } },
  ]) {
    assert.deepEqual(await releaseAdvanceState({ ...input, ...changed, fetchImpl: noFetch }),
      { ready: false, missing: null });
  }

  const partial = await releaseAdvanceState({ ...input, fetchImpl: async url => {
    const name = decodeURIComponent(new URL(url).pathname.split('/')[1]);
    return name === '@ihyeon/browser-error-log-react' ? response(404) : response(200, metadata(name));
  } });
  assert.deepEqual(partial, { ready: false, missing: ['@ihyeon/browser-error-log-react'] });
  await assert.rejects(releaseAdvanceState({ ...input, fetchImpl: async url => {
    const name = decodeURIComponent(new URL(url).pathname.split('/')[1]);
    return response(200, metadata(name, '0.1.3', 'sha512-wrong'));
  } }), /integrity mismatch/);
});

test('publisher proof requires this tag, commit, workflow and both successful jobs in the latest attempt', async () => {
  const run = {
    id: 42, run_attempt: 2, event: 'workflow_dispatch', path: '.github/workflows/publish.yml',
    repository: { full_name: 'hyeonse-swing/browser-error-log' },
    head_repository: { full_name: 'hyeonse-swing/browser-error-log' },
    head_branch: 'v0.1.5', head_sha: 'tag-commit',
  };
  const job = { name: 'publish', status: 'completed', conclusion: 'success',
    run_id: 42, run_attempt: 2, head_branch: 'v0.1.5', head_sha: 'tag-commit' };
  const releaseJob = { ...job, name: 'github_release' };
  const proof = { tag: 'v0.1.5', headSha: 'tag-commit', runId: '42', attempt: '2' };
  const api = (candidateRun = run, jobs = [job, releaseJob]) => async path =>
    path.includes('/jobs?') ? { total_count: jobs.length, jobs } : candidateRun;
  assert.equal(await verifiedPublishAttempt({ ...proof, api: api() }), true);
  assert.equal(isSuccessfulTaggedPublishRun({ ...run, status: 'completed', conclusion: 'success' },
    'v0.1.5', 'tag-commit'), true);
  assert.equal(isSuccessfulTaggedPublishRun({ ...run, status: 'completed', conclusion: 'success', head_branch: 'main' },
    'v0.1.5', 'tag-commit'), false);
  assert.equal(isSuccessfulTaggedPublishRun({ ...run, status: 'completed', conclusion: 'success', path: '.github/workflows/other.yml' },
    'v0.1.5', 'tag-commit'), false);
  for (const changed of [
    { head_sha: 'another-commit' }, { head_branch: 'v0.1.2' },
    { path: '.github/workflows/other.yml' }, { event: 'push' },
    { run_attempt: 1 }, { repository: { full_name: 'someone/else' } },
  ]) {
    assert.equal(await verifiedPublishAttempt({ ...proof, api: api({ ...run, ...changed }) }), false);
  }
  for (const changed of [
    { conclusion: 'failure' }, { status: 'in_progress' }, { run_attempt: 1 },
    { head_sha: 'another-commit' }, { name: 'catchup' },
  ]) {
    assert.equal(await verifiedPublishAttempt({ ...proof, api: api(run, [{ ...job, ...changed }, releaseJob]) }), false);
    assert.equal(await verifiedPublishAttempt({ ...proof, api: api(run, [job, { ...releaseJob, ...changed }]) }), false);
  }
  assert.equal(await verifiedPublishAttempt({ ...proof, api: api(run, [job]) }), false);
  assert.equal(await verifiedPublishAttempt({ ...proof, attempt: '1', api: api() }), false);
  assert.equal(await verifiedPublishAttempt({ ...proof, runId: 'invalid', api: async () => { throw Error('unexpected API call'); } }), false);
  const legacySha = 'e711a54ea73294daf771921c95b3d5a61d08b0dd';
  const legacyRun = { ...run, head_branch: 'v0.1.4', head_sha: legacySha };
  const legacyJob = { ...job, head_branch: 'v0.1.4', head_sha: legacySha };
  assert.equal(await verifiedPublishAttempt({ tag: 'v0.1.4', headSha: legacySha,
    runId: '42', attempt: '2', api: api(legacyRun, [legacyJob]) }), true);
  assert.equal(await verifiedPublishAttempt({ tag: 'v0.1.4', headSha: 'different',
    runId: '42', attempt: '2', api: api({ ...legacyRun, head_sha: 'different' }, [{ ...legacyJob, head_sha: 'different' }]) }), false);
});

test('GitHub Release notes contain source commits, all package versions and exact compare link', () => {
  const previousRef = 'v0.1.4';
  const tag = 'v0.1.5';
  const sha = 'a'.repeat(40);
  const notes = buildGithubReleaseNotes({ tag, previousRef,
    commits: [{ sha, subject: 'fix: capture [network] failures' }] });
  assert.ok(notes.includes(String.raw`fix: capture \[network\] failures`));
  assert.match(notes, new RegExp(`github.com/hyeonse-swing/browser-error-log/commit/${sha}`));
  for (const pkg of PACKAGES) assert.ok(notes.includes(`www.npmjs.com/package/${pkg.name}/v/0.1.5`));
  assert.ok(notes.includes('github.com/hyeonse-swing/browser-error-log/compare/v0.1.4...v0.1.5'));
  assert.match(buildGithubReleaseNotes({ tag, previousRef, commits: [] }), /No source commits/);
});

test('GitHub Release creation is idempotent and rejects drafts or mismatched notes', () => {
  const tag = 'v0.1.5';
  const notes = 'expected notes\n';
  const release = { tag_name: tag, draft: false, published_at: '2026-10-12T00:00:00Z', body: notes };
  let current = null;
  let creates = 0;
  const lookup = () => current;
  const create = () => { creates++; current = release; };
  const args = { tag, notes, lookup, create };
  assert.equal(ensureGithubRelease(args), 'created');
  assert.equal(ensureGithubRelease(args), 'already published');
  assert.equal(creates, 1);
  current = { ...release, draft: true };
  assert.throws(() => ensureGithubRelease(args), /expected notes/);
  current = { ...release, body: 'other notes' };
  assert.throws(() => ensureGithubRelease(args), /expected notes/);
  current = null;
  assert.throws(() => ensureGithubRelease({ ...args, create: () => { throw Error('permission denied'); } }), /permission denied/);
  assert.equal(ensureGithubRelease({ ...args, create: () => {
    current = release;
    throw Error('already exists');
  } }), 'already published');
});

test('registry visibility retries 404, then verifies digest; server errors do not retry', async () => {
  let requests = 0;
  const fetched = await waitForRegistryPackage('@ihyeon/browser-error-log', manifest, {
    fetchImpl: async () => (++requests < 3 ? response(404) : response(200, metadata('@ihyeon/browser-error-log'))),
    sleepImpl: async () => {},
  });
  assert.equal(fetched.version, '0.1.3');
  assert.equal(requests, 3);
  requests = 0;
  await assert.rejects(waitForRegistryPackage('@ihyeon/browser-error-log', manifest, {
    fetchImpl: async () => { requests++; return response(503); },
    sleepImpl: async () => {},
  }), /HTTP 503/);
  assert.equal(requests, 1);
});
