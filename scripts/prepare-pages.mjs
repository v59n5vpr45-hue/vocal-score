import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const dist = 'dist';
const docs = 'docs';

await mkdir(docs, { recursive: true });
await rm(join(docs, 'assets'), { recursive: true, force: true });
for (const item of await readdir(dist)) {
  await cp(join(dist, item), join(docs, item), { recursive: true, force: true });
}
console.log('Copied dist/ to docs/ for GitHub Pages.');
