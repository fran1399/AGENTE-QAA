#!/usr/bin/env node
/**
 * M-43 (Fase F) - Backup / verificacion / restauracion de directorios de datos.
 *
 * Solo Node stdlib. El backup copia los arboles indicados a
 * <dest>/files/<restore_name>/... y escribe <dest>/manifest.json con SHA-256
 * por archivo. La restauracion verifica hashes antes de copiar.
 *
 * Uso:
 *   node automation/scripts/backup-restore.mjs backup <destDir> <srcDir> [srcDir...]
 *   node automation/scripts/backup-restore.mjs verify <backupDir>
 *   node automation/scripts/backup-restore.mjs restore <backupDir> <targetDir> [--force]
 * Salidas: una linea JSON en stdout. Codigos: 0 ok, 1 verificacion fallida, 2 uso/IO.
 */
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';

function fail(code, message, details) {
  process.stdout.write(`${JSON.stringify({ ok: false, code, message, ...(details ? { details } : {}) })}\n`);
  process.exit(code === 'VERIFY_FAILED' ? 1 : 2);
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function walk(dir, base, out, skipped) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) { skipped.push(full); continue; }
    if (entry.isDirectory()) { walk(full, base, out, skipped); continue; }
    if (entry.isFile()) out.push(full);
  }
  return out;
}

function sanitizeSegment(name) {
  return name.replace(/[^A-Za-z0-9._-]/g, '_') || 'data';
}

function assignRestoreNames(inputs) {
  const used = new Map();
  return inputs.map((input) => {
    const base = sanitizeSegment(basename(resolve(input)) || 'data');
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  });
}

function backup(destRaw, srcRawList) {
  const dest = resolve(destRaw);
  if (existsSync(dest) && readdirSync(dest).length > 0) {
    fail('USAGE', `El destino ya existe y no esta vacio: ${dest}`);
  }
  const inputs = srcRawList.map((p) => resolve(p));
  for (const input of inputs) {
    if (!existsSync(input) || !statSync(input).isDirectory()) fail('USAGE', `Origen inexistente o no es directorio: ${input}`);
  }
  const restoreNames = assignRestoreNames(inputs);
  const tmp = `${dest}.tmp-${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(join(tmp, 'files'), { recursive: true });
  const sources = [];
  let totalFiles = 0;
  let totalBytes = 0;
  const skipped = [];
  inputs.forEach((input, index) => {
    const restoreName = restoreNames[index];
    const files = walk(input, input, [], skipped).sort();
    const records = files.map((file) => {
      const rel = relative(input, file).split(sep).join('/');
      const stored = `files/${restoreName}/${rel}`;
      const target = join(tmp, 'files', restoreName, rel);
      mkdirSync(join(target, '..'), { recursive: true });
      cpSync(file, target);
      const size = statSync(target).size;
      totalBytes += size;
      return { source_path: rel, stored, size, sha256: sha256File(target) };
    });
    totalFiles += records.length;
    sources.push({ input, restore_name: restoreName, files: records });
  });
  const manifest = {
    schema_version: 1,
    kind: 'qantera-backup',
    created_at: new Date().toISOString(),
    sources,
    skipped_symlinks: skipped,
    totals: { files: totalFiles, bytes: totalBytes },
  };
  writeFileSync(join(tmp, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
  renameSync(tmp, dest);
  process.stdout.write(`${JSON.stringify({ ok: true, command: 'backup', dest, files: totalFiles, bytes: totalBytes, skipped_symlinks: skipped.length })}\n`);
}

function loadManifest(backupDir) {
  const manifestPath = join(resolve(backupDir), 'manifest.json');
  if (!existsSync(manifestPath)) fail('USAGE', `No hay manifest.json en: ${backupDir}`);
  try {
    return JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    fail('USAGE', `manifest.json corrupto en: ${backupDir}`);
  }
}

function verify(backupDir) {
  const root = resolve(backupDir);
  const manifest = loadManifest(root);
  const failures = [];
  let checked = 0;
  for (const source of manifest.sources ?? []) {
    for (const file of source.files ?? []) {
      checked += 1;
      const storedPath = join(root, ...String(file.stored).split('/'));
      if (!existsSync(storedPath)) { failures.push({ stored: file.stored, reason: 'missing' }); continue; }
      const size = statSync(storedPath).size;
      if (size !== file.size) { failures.push({ stored: file.stored, reason: 'size_mismatch' }); continue; }
      if (sha256File(storedPath) !== file.sha256) failures.push({ stored: file.stored, reason: 'sha256_mismatch' });
    }
  }
  if (failures.length > 0) fail('VERIFY_FAILED', 'Verificacion de backup fallida', { checked, failures: failures.slice(0, 20) });
  process.stdout.write(`${JSON.stringify({ ok: true, command: 'verify', checked, failures: 0 })}\n`);
}

function restore(backupDir, targetRaw, force) {
  const root = resolve(backupDir);
  const target = resolve(targetRaw);
  const manifest = loadManifest(root);
  if (existsSync(target) && readdirSync(target).length > 0 && !force) {
    fail('USAGE', `El destino no esta vacio (use --force para sobrescribir): ${target}`);
  }
  verifyInternal(root, manifest);
  let restored = 0;
  for (const source of manifest.sources ?? []) {
    for (const file of source.files ?? []) {
      const storedPath = join(root, ...String(file.stored).split('/'));
      const outPath = join(target, source.restore_name, ...String(file.source_path).split('/'));
      mkdirSync(join(outPath, '..'), { recursive: true });
      cpSync(storedPath, outPath);
      restored += 1;
    }
  }
  process.stdout.write(`${JSON.stringify({ ok: true, command: 'restore', target, restored })}\n`);
}

function verifyInternal(root, manifest) {
  for (const source of manifest.sources ?? []) {
    for (const file of source.files ?? []) {
      const storedPath = join(root, ...String(file.stored).split('/'));
      if (!existsSync(storedPath) || sha256File(storedPath) !== file.sha256) {
        fail('VERIFY_FAILED', `Archivo almacenado invalido, restauracion abortada: ${file.stored}`);
      }
    }
  }
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === 'backup') {
    if (rest.length < 2) fail('USAGE', 'Uso: backup <destDir> <srcDir> [srcDir...]');
    backup(rest[0], rest.slice(1));
  } else if (command === 'verify') {
    if (rest.length !== 1) fail('USAGE', 'Uso: verify <backupDir>');
    verify(rest[0]);
  } else if (command === 'restore') {
    const force = rest.includes('--force');
    const args = rest.filter((a) => a !== '--force');
    if (args.length !== 2) fail('USAGE', 'Uso: restore <backupDir> <targetDir> [--force]');
    restore(args[0], args[1], force);
  } else {
    fail('USAGE', 'Comando: backup | verify | restore');
  }
} catch (error) {
  if (error && typeof error === 'object' && 'code' in error && Number.isInteger(error.exitCode)) throw error;
  process.stdout.write(`${JSON.stringify({ ok: false, code: 'IO_ERROR', message: error instanceof Error ? error.message : String(error) })}\n`);
  process.exit(2);
}
