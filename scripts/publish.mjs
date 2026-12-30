import { build } from 'vite';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const live = path.join(root, 'dist');
const stage = await fs.mkdtemp(path.join(root, '.publish-'));
try {
  await build({ root, build: { outDir: stage } });
  const html = await fs.readFile(path.join(stage, 'index.html'), 'utf8');
  const assets = [...html.matchAll(/(?:src|href)="[^"]*?assets\/([^"?]+)"/g)].map(m => m[1]);
  if (!assets.some(name => name.endsWith('.js'))) throw Error('No entry script in build');
  for (const asset of assets) await fs.access(path.join(stage, 'assets', asset));
  await fs.mkdir(live, { recursive: true });
  // Keep earlier hashed assets available to browsers that still have the previous HTML.
  for (const item of await fs.readdir(stage)) {
    if (item !== 'index.html') await fs.cp(path.join(stage, item), path.join(live, item), { recursive: true });
  }
  await fs.rename(path.join(stage, 'index.html'), path.join(live, 'index.html'));
  console.log('Published verified entry page and assets');
} finally {
  if (path.dirname(stage) === path.resolve(root) && path.basename(stage).startsWith('.publish-')) {
    await fs.rm(stage, { recursive: true, force: true });
  }
}
