import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyAiBundle } from './verify-ai-bundle.mjs';

// Install the actual package tarballs in an isolated consumer, without tsconfig aliases.
// Everything stays local; this script never publishes a package.
const root = fileURLToPath(new URL('..', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'browser-error-log-package-check-'));
const out = resolve(root, 'output/packages');
mkdirSync(out, { recursive: true });
const npmExecPath = process.env.npm_execpath;
const npm = (args, cwd = root) => {
  const fullArgs = [
    ...args, '--offline', '--update-notifier=false', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', join(scratch, 'cache'),
  ];
  if (npmExecPath && /\.[cm]?js$/i.test(npmExecPath)) {
    return execFileSync(process.execPath, [npmExecPath, ...fullArgs], { cwd, stdio: 'pipe', encoding: 'utf8' });
  }
  return execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', fullArgs, {
    cwd, stdio: 'pipe', encoding: 'utf8', shell: process.platform === 'win32',
  });
};
const pack = (args, destination) => JSON.parse(npm([
  'pack', ...args, '--json', '--pack-destination', destination,
])).map(pkg => join(destination, pkg.filename));
const createConsumer = name => {
  const directory = join(scratch, name);
  mkdirSync(directory);
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name, private: true, type: 'module' }));
  return directory;
};
const packages = ['@ihyeon/browser-error-log-protocol', '@ihyeon/browser-error-log', '@ihyeon/browser-error-log-react'];
const tarballs = pack(packages.flatMap(p => ['--workspace', p]), out);

// Collector/viewer consumers can install only the contracts, without SDK/React.
const protocolConsumer = createConsumer('protocol-smoke');
npm(['install', tarballs[0]], protocolConsumer);
execFileSync(process.execPath, ['--input-type=module', '-e', `
  import { createRequire } from 'node:module';
  import { SCHEMA_VERSION, EVENT_LABELS, getEventReference, formatEventReference, parseEventReference, isBreadcrumbTrail, validateEventBatch, BREADCRUMB_LIMITS } from '@ihyeon/browser-error-log-protocol';
  if (SCHEMA_VERSION !== 1 || EVENT_LABELS.manual !== 'Manual' || EVENT_LABELS.resource !== 'Resource failure') throw Error('Protocol exports invalid');
  const ref = getEventReference({ project: 'web', eventId: 'example', message: 'private' });
  if (ref.project !== 'web' || ref.eventId !== 'example' || 'message' in ref) throw Error('Protocol reference invalid');
  if (parseEventReference(ref)?.eventId !== 'example' || parseEventReference({eventId:'example'}) !== undefined) throw Error('Protocol lookup parsing invalid');
  const text = formatEventReference({ ...ref, message: 'private' });
  if (text !== '{"project":"web","eventId":"example"}' || parseEventReference(text)?.eventId !== 'example') throw Error('Protocol copyable reference invalid');
  if (!isBreadcrumbTrail([]) || BREADCRUMB_LIMITS.count !== 20) throw Error('Breadcrumb contract exports invalid');
  if (!validateEventBatch({schemaVersion: 1, events: []}).ok ||
      validateEventBatch({schemaVersion: 1, events: [{schemaVersion: 1}]}).issue?.path !== 'events[0].eventId') throw Error('Batch validation invalid');
  const require = createRequire(import.meta.url);
  for (const name of ['@ihyeon/browser-error-log', '@ihyeon/browser-error-log-react', 'react']) {
    try { require.resolve(name); throw Error('Protocol unexpectedly requires ' + name); }
    catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
  }
`], { cwd: protocolConsumer, stdio: 'inherit' });
execFileSync(process.execPath, ['-e', `const {SCHEMA_VERSION,formatEventReference,parseEventReference,validateEventBatch}=require('@ihyeon/browser-error-log-protocol');if(SCHEMA_VERSION!==1 || parseEventReference(formatEventReference({project:'web',eventId:'one'}))?.eventId!=='one' || validateEventBatch({schemaVersion:2,events:[]}).issue?.code!=='unsupported_version')throw Error('Protocol CJS export invalid');`], { cwd: protocolConsumer, stdio: 'inherit' });
writeFileSync(join(protocolConsumer, 'consumer.ts'), `import { SCHEMA_VERSION, type EventBatch, type EventType } from '@ihyeon/browser-error-log-protocol';
const resourceType: EventType = 'resource'; void resourceType;
const batch: EventBatch = { schemaVersion: SCHEMA_VERSION, events: [] }; void batch;`);
execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--target', 'ES2022', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', 'consumer.ts'], { cwd: protocolConsumer, stdio: 'inherit' });

// Browser-only consumers must not need React or workspace TypeScript aliases.
const browserConsumer = createConsumer('browser-smoke');
npm(['install', ...tarballs.slice(0, 2)], browserConsumer);
execFileSync(process.execPath, ['--input-type=module', '-e', `
  import { createRequire } from 'node:module';
  import { init, formatEventReference } from '@ihyeon/browser-error-log';
  import { init as initLite, formatEventReference as formatLiteRef } from '@ihyeon/browser-error-log/lite';
  const require = createRequire(import.meta.url);
  try { require.resolve('react'); throw new Error('Browser package unexpectedly requires React'); }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
  const client = init({ project: 'ssr', deliveryStatusLimit: 2 }); client.addBreadcrumb({ message: 'SSR no-op' }); client.clearBreadcrumbs(); await client.flush(); client.destroy();
  if (client.captureExceptionWithReference('SSR') !== undefined) throw Error('SSR returned a reference');
  if (formatEventReference({ project: 'ssr', eventId: 'id' }) !== '{"project":"ssr","eventId":"id"}') throw Error('Browser reference formatter missing');
  if (client.getDeliveryStatus('unknown').state !== 'unknown') throw Error('SSR delivery status invalid');
  const diagnostics = client.getDiagnostics();
  if (diagnostics.dropped !== 0 || diagnostics.inFlight !== 0 || diagnostics.filtered !== 0 || diagnostics.deduplicated !== 0
    || Object.values(diagnostics.droppedByReason).some(count => count !== 0)) throw Error('SSR diagnostics invalid');
  const lite = initLite({ project: 'ssr-lite', deliveryStatusLimit: 2, headers: { 'X-App': 'test' } });
  if (lite.captureExceptionWithReference('SSR') !== undefined || lite.captureMessage('SSR') !== undefined) throw Error('Lite SSR returned an ID');
  if (formatLiteRef({ project: 'ssr-lite', eventId: 'id' }) !== '{"project":"ssr-lite","eventId":"id"}') throw Error('Lite reference formatter missing');
  if (lite.getDeliveryStatus('unknown').state !== 'unknown') throw Error('Lite SSR delivery status invalid');
  const liteFlush = await lite.flushWithResult();
  if (liteFlush.accepted !== 0 || liteFlush.dropped !== 0 || liteFlush.pending !== 0 || liteFlush.beaconQueued !== 0) throw Error('Lite SSR flush invalid');
  lite.destroy();
`], { cwd: browserConsumer, stdio: 'inherit' });
execFileSync(process.execPath, ['-e', `
  const { init: initLite, formatEventReference } = require('@ihyeon/browser-error-log/lite');
  if (formatEventReference({ project: 'cjs', eventId: '1' }) !== '{"project":"cjs","eventId":"1"}') throw Error('Lite CJS formatter invalid');
  const lite = initLite({ project: 'cjs-lite' });
  if (lite.captureMessage('ssr') !== undefined || lite.getStats().queued !== 0) throw Error('Lite CJS SSR invalid');
  lite.destroy();
`], { cwd: browserConsumer, stdio: 'inherit' });

// Repack installed peer/type dependencies, so the check needs neither registry
// access nor a previously warmed npm cache. npm ci is the only prerequisite.
const peers = pack(['react', '@types/react', 'csstype'].map(p => join(root, 'node_modules', p)), scratch);
const consumer = createConsumer('react-smoke');
npm(['install', ...tarballs, ...peers], consumer);
for (const pkg of packages) {
  const pkgDir = join(consumer, 'node_modules', pkg);
  verifyAiBundle(pkgDir);
  const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  if (manifest.sideEffects !== false) throw new Error(`${pkg} must declare sideEffects: false`);
}
for (const entry of ['dist/index.js', 'dist/index.cjs']) {
  const content = readFileSync(join(consumer, 'node_modules/@ihyeon/browser-error-log-react', entry), 'utf8');
  if (!content.startsWith('"use client";')) throw new Error(`React adapter ${entry} must start with "use client";`);
}
writeFileSync(join(consumer, 'consumer.tsx'), `import { init, formatEventReference, type TransportContext, type BrowserErrorLogClient, type BrowserErrorLogBreadcrumbClient, type BrowserErrorLogDiagnosticsClient, type BrowserErrorLogDeliveryClient, type BrowserErrorLogDeliveryStatus, type BrowserErrorLogDiagnostics, type BrowserErrorLogDropReason } from '@ihyeon/browser-error-log';
import { init as initLite, formatEventReference as formatLiteReference, type BrowserErrorLogLiteClient, type BrowserErrorLogLiteOptions } from '@ihyeon/browser-error-log/lite';
import { ErrorBoundary } from '@ihyeon/browser-error-log-react';
import { EVENT_LABELS, type EventBatch } from '@ihyeon/browser-error-log-protocol';
const client: BrowserErrorLogDeliveryClient = init({project:'consumer',enabled:false,deliveryStatusLimit:5,context:{buildChannel:'stable'},getContext:()=>({appSection:'checkout'}),captureGlobalErrors:false,captureUnhandledRejections:false,captureNavigation:true,captureNetworkBreadcrumbs:true,captureErrorCause:true,captureResourceErrors:true,beforeBreadcrumb:breadcrumb=>breadcrumb.category==='http'?null:breadcrumb,ignoreMessages:['Expected diagnostic'] as const,dedupeIntervalMs:5000,pauseWhileOffline:true,maxBatchSize:5,sampleRate:0.1,maxEventsPerMinute:60,transport:async(batch:EventBatch,context:TransportContext)=>{void batch;void context.signal;}});
const liteOptions: BrowserErrorLogLiteOptions = {project:'consumer-lite',enabled:false,headers:{'X-Trace':'1'},sampleRate:0.5,maxBatchSize:10,maxQueueSize:20,deliveryStatusLimit:5,pauseWhileOffline:true,transport:async(batch:EventBatch,context:TransportContext)=>{void batch;void context.signal;}};
const liteClient: BrowserErrorLogLiteClient = initLite(liteOptions);
const liteMsgId: string | undefined = liteClient.captureMessage('lite check'); void liteMsgId;
const liteRefText: string | undefined = formatLiteReference({project:'consumer-lite',eventId:'id'}); void liteRefText;
const liteNode = <ErrorBoundary client={liteClient} onCapture={ref => liteClient.getDeliveryStatus(ref.eventId)} fallback={(_error, reset, ref, text) => <button onClick={reset}>{text ?? ref?.eventId}</button>}><p>Lite</p></ErrorBoundary>; void liteNode;
liteClient.destroy();
const delivery: BrowserErrorLogDeliveryStatus = client.getDeliveryStatus('unknown'); void delivery.state;
const extended: BrowserErrorLogBreadcrumbClient = client;
extended.addBreadcrumb({message:'Checkout',data:{attempt:1}}); extended.clearBreadcrumbs();
const oldClient: BrowserErrorLogClient = {captureException(){},flush:async()=>{},destroy(){},getStats:()=>({queued:0,sent:0,dropped:0})};
const oldBreadcrumbClient: BrowserErrorLogBreadcrumbClient = {...oldClient,addBreadcrumb(){},clearBreadcrumbs(){}};
const oldBreadcrumbNode = <ErrorBoundary client={oldBreadcrumbClient}><p>Compatible breadcrumbs</p></ErrorBoundary>; void oldBreadcrumbNode;
const diagnosticClient: BrowserErrorLogDiagnosticsClient = client;
const diagnostics: BrowserErrorLogDiagnostics = diagnosticClient.getDiagnostics();
const reason: BrowserErrorLogDropReason = 'rateLimit'; void diagnostics.droppedByReason[reason];
const oldNode = <ErrorBoundary client={oldClient}><p>Compatible</p></ErrorBoundary>; void oldNode;
client.captureException(new Error(EVENT_LABELS.manual));
const referenceText: string | undefined = formatEventReference({project:'consumer',eventId:'id'}); void referenceText;
const node = <ErrorBoundary client={client} onCapture={ref => client.getDeliveryStatus(ref.eventId)} fallback={(_error, reset, ref, text) => <button onClick={reset}>{text ?? ref?.eventId}</button>}><p>Ready</p></ErrorBoundary>;
void node; client.destroy();`);
execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--target', 'ES2022', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--jsx', 'react-jsx', 'consumer.tsx'], { cwd: consumer, stdio: 'inherit' });
writeFileSync(join(consumer, 'consumer-cjs.cts'), `import { init, type BrowserErrorLogClient, type PersistentQueueOptions } from '@ihyeon/browser-error-log';
import { init as initLite, type BrowserErrorLogLiteClient } from '@ihyeon/browser-error-log/lite';
import { SCHEMA_VERSION, type EventBatch } from '@ihyeon/browser-error-log-protocol';
import { ErrorBoundary, type ErrorBoundaryProps } from '@ihyeon/browser-error-log-react';
const persistentQueue: PersistentQueueOptions = { key: 'cjs-check' };
const client: BrowserErrorLogClient = init({ project: 'cjs', enabled: false, persistentQueue });
const lite: BrowserErrorLogLiteClient = initLite({ project: 'cjs-lite', enabled: false });
const batch: EventBatch = { schemaVersion: SCHEMA_VERSION, events: [] };
const props: ErrorBoundaryProps = { client, children: null };
void lite; void batch; void props; void ErrorBoundary;`);
execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--target', 'ES2022', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', 'consumer-cjs.cts'], { cwd: consumer, stdio: 'inherit' });
execFileSync(process.execPath, ['--input-type=module', '-e', `import {init} from '@ihyeon/browser-error-log'; import {init as initLite} from '@ihyeon/browser-error-log/lite'; import {ErrorBoundary} from '@ihyeon/browser-error-log-react'; if(typeof ErrorBoundary!=='function') throw new Error('adapter missing'); const c=init({project:'ssr'}); await c.flush(); c.destroy(); const l=initLite({project:'ssr-lite'}); await l.flush(); l.destroy();`], { cwd: consumer, stdio: 'inherit' });
execFileSync(process.execPath, ['-e', `const {init}=require('@ihyeon/browser-error-log');const {init:initLite}=require('@ihyeon/browser-error-log/lite');const {SCHEMA_VERSION}=require('@ihyeon/browser-error-log-protocol');const {ErrorBoundary}=require('@ihyeon/browser-error-log-react');if(SCHEMA_VERSION!==1||typeof ErrorBoundary!=='function')throw Error('exports invalid');const c=init({project:'ssr'});if(c.getDiagnostics().droppedByReason.rateLimit!==0)throw Error('CJS diagnostics missing');c.destroy();const l=initLite({project:'ssr-lite'});if(l.getDeliveryStatus('x').state!=='unknown')throw Error('Lite CJS delivery status missing');l.destroy();`], { cwd: consumer, stdio: 'inherit' });
execFileSync(process.execPath, ['--input-type=module', '-e', `
  import { build } from ${JSON.stringify(pathToFileURL(join(root, 'node_modules/esbuild/lib/main.js')).href)};
  const result = await build({
    stdin: { contents: "import { init } from '@ihyeon/browser-error-log/lite'; import { ErrorBoundary } from '@ihyeon/browser-error-log-react'; export { init, ErrorBoundary };", resolveDir: ${JSON.stringify(consumer)} },
    bundle: true, minify: true, format: 'esm', external: ['react', 'react/jsx-runtime'], write: false,
  });
  const text = Buffer.from(result.outputFiles[0].contents).toString('utf8');
  if (text.includes('XMLHttpRequest') || text.includes('localStorage') || text.includes('invokeGuardedCallbackDev')) {
    throw new Error('Tree-shaking regression: lite + ErrorBoundary pulled full SDK features');
  }
`], { cwd: consumer, stdio: 'inherit' });
console.log('Offline tarball install, standalone protocol, browser without React, public TypeScript declarations, ESM/CJS and SSR smoke: PASS');
console.log(`SDK tarballs: ${out}`);
console.log(`Isolated consumer: ${consumer}`);
