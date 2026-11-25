// Regenerates cloudflare/stubs/lucide-react.js: the lucide icons imported by the app (directly,
// through src/components/icons.ts or through @umami/react-zen) and those @umami/react-zen uses.
// Run from the repository root: node cloudflare/stubs/generate-lucide-react.mjs
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const lucideNames = new Set(Object.keys(require('lucide-react')));
const picked = new Set();

function* sourceFiles(dir) {
  for (const entry of readdirSync(dir)) {
    const file = path.join(dir, entry);

    if (statSync(file).isDirectory()) {
      yield* sourceFiles(file);
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry)) {
      yield file;
    }
  }
}

const sources = ['lucide-react', '@/components/icons', '@umami/react-zen'];
const importPattern = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/g;

for (const file of sourceFiles('src')) {
  for (const [, specifiers, source] of readFileSync(file, 'utf8').matchAll(importPattern)) {
    if (!sources.includes(source)) continue;

    for (const specifier of specifiers.split(',')) {
      const name = specifier.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0];

      if (lucideNames.has(name)) picked.add(name);
    }
  }
}

const zen = readFileSync(require.resolve('@umami/react-zen').replace(/index\.js$/, 'index.mjs'), 'utf8');

for (const [, name] of zen.matchAll(/\b([A-Z][A-Za-z0-9]+)\b/g)) {
  if (lucideNames.has(name)) picked.add(name);
}

const list = [...picked].sort();

writeFileSync(
  'cloudflare/stubs/lucide-react.js',
  `// Server-only stand-in for lucide-react in the Cloudflare build (aliased in next.config.ts).
// @umami/react-zen re-exports the whole package at runtime (\`import * as\`), which keeps all of
// its icons in the server bundle that every cold start parses and compiles. These are the icons
// the app and react-zen reference; regenerate the list when new icons are used:
//   node cloudflare/stubs/generate-lucide-react.mjs
export {
${list.map(name => `  ${name},`).join('\n')}
} from 'lucide-react/dist/esm/lucide-react.mjs';
`,
);

console.log(`${list.length} icons written to cloudflare/stubs/lucide-react.js`);
