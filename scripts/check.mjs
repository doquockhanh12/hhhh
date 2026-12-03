import { readdir, readFile, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
async function visit(dir) {
  const files = [];
  for (const item of await readdir(dir, { withFileTypes: true })) {
    if (item.name.startsWith('.') || ['node_modules', 'dist', 'evidence'].includes(item.name)) continue;
    const name = resolve(dir, item.name);
    files.push(...(item.isDirectory() ? await visit(name) : [name]));
  }
  return files;
}
const scripts = (await visit(root)).filter(name => ['.js', '.mjs'].includes(extname(name)));
for (const name of scripts) {
  const result = spawnSync(process.execPath, ['--check', name], { encoding: 'utf8' });
  if (result.status !== 0) { process.stderr.write(result.stderr); process.exit(result.status || 1); }
}
for (const name of ['src/worker.mjs', 'src/quote.mjs', 'public/index.html', 'public/app.js', 'public/app.css']) await stat(resolve(root, name));
const html = await readFile(resolve(root, 'public/index.html'), 'utf8');
if (!html.includes('lang="vi"')) throw new Error('HTML must retain the Vietnamese language declaration.');
console.log(`PASS: syntax for ${scripts.length} JS modules and required source assets.`);
