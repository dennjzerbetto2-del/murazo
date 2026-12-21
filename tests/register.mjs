import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const roots = new Map();

function projectRoot(parentURL) {
  if (!parentURL?.startsWith('file:')) return;
  const dir = dirname(fileURLToPath(parentURL));
  if (roots.has(dir)) return roots.get(dir);
  let current = dir;
  while (true) {
    if (existsSync(join(current, 'src', 'types', 'sync.ts'))) {
      roots.set(dir, current);
      return current;
    }
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

// Node esegue i sorgenti TypeScript senza passare da Next: risolviamo
// l'alias del progetto e le importazioni TypeScript senza estensione.
registerHooks({
  resolve(specifier, context, next) {
    const isAlias = specifier.startsWith('@/');
    const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
    if (!isAlias && !(isRelative && !extname(specifier))) return next(specifier, context);

    const root = projectRoot(context.parentURL);
    if (!root) return next(specifier, context);
    const parentPath = fileURLToPath(context.parentURL);
    const base = isAlias
      ? resolve(root, 'src', specifier.slice(2))
      : resolve(dirname(parentPath), specifier);
    const sourcePath = relative(join(root, 'src'), base);
    if (sourcePath === '..' || sourcePath.startsWith(`..${sep}`)) {
      return next(specifier, context);
    }

    for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
      if (existsSync(candidate)) return next(pathToFileURL(candidate).href, context);
    }
    return next(specifier, context);
  },
});
