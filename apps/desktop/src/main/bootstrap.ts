import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

import dotenv from 'dotenv';

import { BUNDLED_RUNTIME_ENV } from './generated/runtimeEnv';

const currentFile = fileURLToPath(import.meta.url);
const currentDir = path.dirname(currentFile);
const envPath = path.resolve(currentDir, '../../.env');

if (existsSync(envPath)) {
	dotenv.config({ path: envPath, override: true, quiet: true });
}

for (const [key, value] of Object.entries(BUNDLED_RUNTIME_ENV)) {
	if (!process.env[key] && value) {
		process.env[key] = value;
	}
}

await import('./index');