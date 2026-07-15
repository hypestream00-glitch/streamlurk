import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentFile = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(currentFile), '..');

const mainBundlePath = path.join(repoRoot, 'apps', 'desktop', 'out', 'main', 'index.js');
const preloadBundlePath = path.join(repoRoot, 'apps', 'desktop', 'out', 'preload', 'index.js');

const readText = (filePath) => readFileSync(filePath, 'utf8');

const assertIncludes = (content, needle, filePath, hint) => {
  if (!content.includes(needle)) {
    throw new Error(`Kick IPC build verification failed: missing ${hint} in ${filePath}`);
  }
};

const assertExcludes = (content, needle, filePath, hint) => {
  if (content.includes(needle)) {
    throw new Error(`Kick IPC build verification failed: found unexpected ${hint} in ${filePath}`);
  }
};

const mainBundle = readText(mainBundlePath);
assertIncludes(
  mainBundle,
  'auth:sign-in-kick',
  mainBundlePath,
  'literal auth:sign-in-kick channel in main bundle'
);
assertIncludes(
  mainBundle,
  'services.auth.signInWithKick(',
  mainBundlePath,
  'main-process Kick OAuth service call'
);
assertExcludes(mainBundle, 'authsign-in-kick', mainBundlePath, 'legacy authsign-in-kick channel in main bundle');

const preloadBundle = readText(preloadBundlePath);
assertIncludes(
  preloadBundle,
  'auth:sign-in-kick',
  preloadBundlePath,
  'literal auth:sign-in-kick channel in preload bundle'
);
assertIncludes(
  preloadBundle,
  'ipcRenderer.invoke',
  preloadBundlePath,
  'preload bridge for signInWithKick'
);
assertExcludes(
  preloadBundle,
  'authsign-in-kick',
  preloadBundlePath,
  'legacy authsign-in-kick channel in preload bundle'
);

console.log('Kick IPC build verification passed.');