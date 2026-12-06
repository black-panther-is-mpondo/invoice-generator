// Local-only helper; no external packages, network calls or automatic matching.
// Usage: node scripts/build-legacy-bundle.mjs <mapping.json> <output.json>
import { open, readFile, realpath, stat, unlink } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const MiB = 1024 * 1024;
const root = await realpath(fileURLToPath(new URL('..', import.meta.url)));
let binaryBytes = 0;
let jsonBytes = 0;
let outputCreated = false;
let output;
function fail(message) {
  throw new Error(message);
}
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    fail('Expected a mapping object.');
  return value;
}
function outsideRepo(path) {
  const rel = relative(root, path);
  return (
    rel === '..' ||
    rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) ||
    isAbsolute(rel)
  );
}
async function json(path, limit) {
  const info = await stat(path);
  if (!info.isFile() || info.size > limit)
    fail('A JSON input exceeds its size limit.');
  jsonBytes += info.size;
  if (jsonBytes > 48 * MiB) fail('Structured input exceeds 48 MiB.');
  return object(
    JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')),
  );
}
async function main() {
  if (process.argv.length !== 4)
    fail('Supply a private mapping JSON path and a new output JSON path.');
  const mappingPath = await realpath(resolve(process.argv[2]));
  const outputArg = resolve(process.argv[3]);
  output = resolve(await realpath(dirname(outputArg)), basename(outputArg));
  if (!outsideRepo(output))
    fail('Write migration bundles outside the repository.');
  const mapping = await json(mappingPath, 4 * MiB);
  const pathOf = (value) => {
    if (typeof value !== 'string' || !value.trim())
      fail('A required source path is missing.');
    return resolve(dirname(mappingPath), value);
  };
  async function original(raw) {
    const { sequence, sourceName, originalPath, date } = object(raw);
    if (!Number.isSafeInteger(sequence) || sequence < 1)
      fail('Each document needs its verified positive sequence.');
    let artifact;
    let name = sourceName;
    if (originalPath === null) {
      if (typeof name !== 'string' || !name.trim())
        fail('Missing originals require explicit sourceName.');
      artifact = { kind: 'missing' };
    } else {
      const source = pathOf(originalPath);
      const info = await stat(source);
      if (!info.isFile() || info.size < 5 || info.size > 32 * MiB)
        fail('An original PDF is outside the supported size limits.');
      binaryBytes += info.size;
      if (binaryBytes > 80 * MiB) fail('Original assets exceed 80 MiB.');
      const bytes = await readFile(source);
      if (
        bytes.length !== info.size ||
        bytes.subarray(0, 5).toString('ascii') !== '%PDF-'
      )
        fail('An original PDF is unreadable or changed.');
      name ??= basename(source);
      artifact = {
        kind: 'pdf',
        byteLength: bytes.length,
        base64: bytes.toString('base64'),
      };
    }
    return {
      sequence,
      sourceName: name,
      original: artifact,
      ...(date === undefined ? {} : { date }),
    };
  }
  if (
    !Array.isArray(mapping.records) ||
    !Array.isArray(mapping.projects) ||
    !Array.isArray(mapping.customers)
  )
    fail('Supply records, projects and customers arrays.');
  if (
    mapping.records.length +
      mapping.projects.length +
      mapping.customers.length >
    20000
  )
    fail('Too many mapping entries.');
  const records = [];
  for (const raw of mapping.records) {
    const item = object(raw);
    records.push({
      customerKey: item.customerKey,
      record: await json(pathOf(item.recordPath), 16 * MiB),
      invoice: await original(item.invoice),
      ...(item.receipt ? { receipt: await original(item.receipt) } : {}),
      ...(item.method ? { method: item.method } : {}),
    });
  }
  const projects = [];
  for (const raw of mapping.projects) {
    const item = object(raw);
    projects.push({
      customerKey: item.customerKey,
      currencyCode: item.currencyCode,
      record: await json(pathOf(item.recordPath), 16 * MiB),
    });
  }
  const content = JSON.stringify({
    format: 'invoice-generator-legacy-migration',
    version: 1,
    business: mapping.business,
    currencyCode: mapping.currencyCode,
    locale: mapping.locale,
    customers: mapping.customers,
    records,
    projects,
  });
  if (Buffer.byteLength(content) > 128 * MiB) fail('Bundle exceeds 128 MiB.');
  const file = await open(output, 'wx', 0o600);
  outputCreated = true;
  try {
    await file.writeFile(content, 'utf8');
    await file.sync();
  } finally {
    await file.close();
  }
  console.log(
    'Private migration bundle created. Validate and review it in Local storage before restoring.',
  );
}
try {
  await main();
} catch (error) {
  if (outputCreated && output) await unlink(output).catch(() => {});
  // Never print private record contents, filenames or absolute paths.
  console.error(
    error?.code
      ? 'Migration bundle could not be created. Check source paths, access and whether the output already exists.'
      : error instanceof SyntaxError
        ? 'Invalid source JSON.'
        : 'Migration bundle could not be created. Check the mapping and size limits.',
  );
  process.exitCode = 1;
}
