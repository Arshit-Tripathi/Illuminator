// Copies dist/ into extension/app/ and verifies the result is MV3-CSP safe.
import { cpSync, rmSync, readFileSync, existsSync } from 'node:fs';

rmSync('extension/app', { recursive: true, force: true });
cpSync('dist', 'extension/app', { recursive: true });

const html = readFileSync('extension/app/index.html', 'utf8');
const inline = html.match(/<script(?![^>]*\ssrc=)[^>]*>[\s\S]*?<\/script>/gi);
if (inline) { console.error('FAIL: inline script in extension/app/index.html'); process.exit(1); }
const absolute = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]).filter((u) => u !== '/vite.svg');
if (absolute.length) { console.error('FAIL: absolute asset URLs break under /app/:', absolute); process.exit(1); }
if (!existsSync('extension/manifest.json')) process.exit(1);
console.log('extension/app rebuilt; no inline scripts, relative asset URLs.');
