// Transcode actual downloaded Playwright videos. No browser is opened by this script.
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, relative, resolve } from 'node:path';
import { parseOptions } from './http-evidence.mjs';
const options = parseOptions(process.argv.slice(2));
const input = resolve(options.input || 'test-results');
const output = resolve(options.output || 'evidence/videos');
const ffmpeg = options.ffmpeg || 'ffmpeg';
const version = spawnSync(ffmpeg, ['-version'], { encoding: 'utf8' });
if (version.status !== 0) throw new Error('FFmpeg is required to convert actual .webm recordings to .mp4.');
async function findVideos(dir) {
  const found = [];
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, item.name);
    if (item.isDirectory()) found.push(...await findVideos(path));
    else if (item.name.endsWith('.webm')) found.push(path);
  }
  return found.sort();
}
const sources = await findVideos(input);
if (sources.length === 0) throw new Error('No actual Playwright .webm videos found. Nothing was generated.');
await mkdir(output, { recursive: true });
const records = [];
for (let index = 0; index < sources.length; index++) {
  const source = sources[index];
  const name = relative(input, source).replace(/\.webm$/i, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 150);
  const target = resolve(output, `${String(index + 1).padStart(2, '0')}-${name || basename(source)}.mp4`);
  const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', source, '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', target], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || 'FFmpeg conversion failed.');
  const sha = async path => createHash('sha256').update(await readFile(path)).digest('hex');
  records.push({ source, sourceBytes: (await stat(source)).size, sourceSha256: await sha(source), output: target, outputBytes: (await stat(target)).size, outputSha256: await sha(target) });
  console.log(`Converted actual recording: ${target}`);
}
await writeFile(resolve(output, 'conversion-manifest.json'), JSON.stringify({ kind: 'actual-recording-format-conversion', convertedAt: new Date().toISOString(), operation: 'WebM to H.264 MP4; no synthetic frames, status overlays, audio or speed changes', ffmpegVersion: version.stdout.split('\n')[0], recordings: records }, null, 2) + '\n');
