export type Dependency = {
  name: string;
  version: string;
  versionResolved: boolean;
  source: 'package.json' | 'package-lock.json' | 'manual entry';
};

export class ScannerInputError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validPackageName(name: string) {
  if (!name || name.length > 214 || /\s/.test(name)) return false;
  const parts = name.startsWith('@') ? name.slice(1).split('/') : [name];
  return (parts.length === 1 || (name.startsWith('@') && parts.length === 2)) &&
    parts.every(part => /^[a-z0-9][a-z0-9._~-]*$/i.test(part));
}

function exactVersion(specifier: string) {
  const value = specifier.trim().replace(/^[=v\s]+/, '');
  return /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value) ? value : '';
}

function addDependency(list: Dependency[], name: string, rawVersion: string, source: Dependency['source']) {
  const cleanName = name.trim();
  if (!validPackageName(cleanName)) return;
  const resolved = exactVersion(rawVersion);
  const version = resolved || rawVersion.trim().slice(0, 100) || 'Version not resolved';
  if (!list.some(item => item.name === cleanName && item.version === version)) {
    list.push({ name: cleanName, version, versionResolved: Boolean(resolved), source });
  }
}

function packageNameFromLockPath(path: string) {
  const marker = path.lastIndexOf('node_modules/');
  if (marker < 0) return '';
  const segments = path.slice(marker + 'node_modules/'.length).split('/');
  return segments[0]?.startsWith('@') ? `${segments[0]}/${segments[1] ?? ''}` : segments[0] ?? '';
}

function dependenciesFromLock(lockfile: unknown) {
  if (!isObject(lockfile)) return [];
  const dependencies: Dependency[] = [];

  if (isObject(lockfile.packages)) {
    for (const [path, entry] of Object.entries(lockfile.packages)) {
      if (!path || !path.includes('node_modules/') || !isObject(entry) || entry.link === true) continue;
      const name = typeof entry.name === 'string' ? entry.name : packageNameFromLockPath(path);
      if (typeof entry.version === 'string') addDependency(dependencies, name, entry.version, 'package-lock.json');
    }
  }

  if (!dependencies.length && isObject(lockfile.dependencies)) {
    const visit = (tree: JsonObject) => {
      for (const [name, entry] of Object.entries(tree)) {
        if (!isObject(entry)) continue;
        if (typeof entry.version === 'string') addDependency(dependencies, name, entry.version, 'package-lock.json');
        if (isObject(entry.dependencies)) visit(entry.dependencies);
      }
    };
    visit(lockfile.dependencies);
  }

  return dependencies;
}

function dependenciesFromManifest(manifest: unknown) {
  if (!isObject(manifest)) return [];
  const dependencies: Dependency[] = [];
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const values = manifest[field];
    if (!isObject(values)) continue;
    for (const [name, version] of Object.entries(values)) {
      if (typeof version === 'string') addDependency(dependencies, name, version, 'package.json');
    }
  }
  return dependencies;
}

function dependenciesFromManual(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return [];
  const dependencies: Dependency[] = [];
  const lines = value.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  for (const line of lines) {
    const splitAt = line.lastIndexOf('@');
    const name = line.startsWith('@') ? line.slice(0, splitAt) : line.slice(0, splitAt);
    const version = line.slice(splitAt + 1).trim();
    if (splitAt < 1 || !version || !validPackageName(name) || !exactVersion(version)) {
      throw new ScannerInputError(`Use an exact version for each entry, like lodash@4.17.20. Check: ${line.slice(0, 80)}`);
    }
    addDependency(dependencies, name, version, 'manual entry');
  }
  return dependencies;
}

export function collectDependencies(input: { manifest?: unknown; lockfile?: unknown; manual?: unknown }) {
  if (input.manifest !== undefined && !isObject(input.manifest)) {
    throw new ScannerInputError('package.json must contain a JSON object.');
  }
  if (input.lockfile !== undefined && (!isObject(input.lockfile) || (!isObject(input.lockfile.packages) && !isObject(input.lockfile.dependencies)))) {
    throw new ScannerInputError('package-lock.json must contain a packages or dependencies object.');
  }
  const manual = dependenciesFromManual(input.manual);
  const locked = input.lockfile ? dependenciesFromLock(input.lockfile) : [];
  const manifest = dependenciesFromManifest(input.manifest);
  const combined = [...locked, ...(locked.length ? [] : manifest), ...manual];
  const unique = combined.filter((item, index, list) => list.findIndex(other => other.name === item.name && other.version === item.version) === index);
  if (!unique.length) throw new ScannerInputError('Choose a package.json or package-lock.json, or enter dependencies manually.');
  if (unique.length > 500) throw new ScannerInputError('This first version supports up to 500 resolved dependencies per scan.');
  return unique;
}
