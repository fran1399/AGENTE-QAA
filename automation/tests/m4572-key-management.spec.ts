/**
 * M-45.7.2 - Envelope encryption, rotacion/migracion v1→v2, revocacion
 * guardada, KMS CLI fail-closed y aislamiento por proyecto (vaults separados).
 * Sin KMS/HSM real en el entorno: ese modo queda NOT VERIFIED por diseño.
 */
import { test, expect } from '@playwright/test';
import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EnterpriseIntegrationService } from '../integrations/enterprise/enterprise-service.js';
import { IntegrationManager } from '../integrations/integration-manager.js';
import { LocalKeyProvider } from '../security/key-provider.js';
import {
  EnvelopeCipher, EnvelopeError, KmsCliBackend, LocalKekBackend, type EnvelopeEntry,
} from '../security/envelope-crypto.js';

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

interface VaultInternals {
  vault: {
    set(connectorId: string, name: string, value: string): void;
    resolve(connectorId: string, name: string): string | null;
    count(): number;
    countByVersion(version: number): number;
  };
}

function makeService(dir: string, sub: string, provider?: LocalKeyProvider): EnterpriseIntegrationService {
  const root = join(dir, sub);
  mkdirSync(root, { recursive: true });
  return new EnterpriseIntegrationService({
    rootDir: root,
    projectId: sub.toUpperCase(),
    repoRoot: process.cwd(),
    integrations: new IntegrationManager({ rootDir: join(root, 'integrations') }),
    ...(provider ? { keyProvider: provider } : {}),
  });
}

test('1. envelope v2: cada escritura usa DEK propia envuelta; lectura y rotacion por re-envoltura', async () => {
  const dir = tempDir('agente-qaa-m4572-env-');
  try {
    const provider = new LocalKeyProvider(join(dir, 'keys'));
    const cipher = new EnvelopeCipher(new LocalKekBackend(provider), provider);
    const a = cipher.encrypt('secreto-a');
    const b = cipher.encrypt('secreto-a');
    expect(a.envelope).toBe(2);
    expect(a.key_version).toBe(1);
    expect(a.dek_wrapped).toBeTruthy();
    // DEK por secreto: mismo plaintext, ciphertext/DEK distintos.
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.dek_wrapped).not.toBe(b.dek_wrapped);
    expect(cipher.decrypt(a)).toBe('secreto-a');

    const rotated = provider.rotate('tester');
    expect(rotated.to).toBe(2);
    const rewrapped = cipher.rewrap(a);
    expect(rewrapped.key_version).toBe(2);
    expect(rewrapped.ciphertext).toBe(a.ciphertext); // el dato NO se re-cifra
    expect(cipher.decrypt(rewrapped)).toBe('secreto-a');

    // Manipulacion del ciphertext o del blob envuelto → INTEGRITY, nunca plaintext parcial.
    const tampered = { ...rewrapped, ciphertext: Buffer.from('xxxx').toString('base64') };
    expect(() => cipher.decrypt(tampered)).toThrow(EnvelopeError);
    const tamperedDek = { ...rewrapped, dek_wrapped: Buffer.alloc(32, 9).toString('base64') };
    expect(() => cipher.decrypt(tamperedDek)).toThrow(EnvelopeError);
    const incomplete = { iv: '', tag: '', ciphertext: '' } as EnvelopeEntry;
    expect(() => cipher.decrypt(incomplete)).toThrow(/incompleta/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2. compatibilidad historica: entradas v1 se leen y migran a v2 al rotar', async () => {
  const dir = tempDir('agente-qaa-m4572-legacy-');
  try {
    const provider = new LocalKeyProvider(join(dir, 'keys'));
    const v = provider.activeVersion();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', provider.getKey(v), iv);
    const legacyCiphertext = Buffer.concat([cipher.update('legacy-secret', 'utf8'), cipher.final()]);
    const legacy: EnvelopeEntry = {
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: legacyCiphertext.toString('base64'),
      key_version: v,
    };
    const envelope = new EnvelopeCipher(new LocalKekBackend(provider), provider);
    expect(envelope.decrypt(legacy)).toBe('legacy-secret');
    provider.rotate('tester');
    const migrated = envelope.rewrap(legacy);
    expect(migrated.envelope).toBe(2);
    expect(migrated.key_version).toBe(2);
    expect(envelope.decrypt(migrated)).toBe('legacy-secret');
    // La v1 sigue legible mientras la KEK vieja no este revocada.
    expect(envelope.decrypt(legacy)).toBe('legacy-secret');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3. vault enterprise: escrituras v2, rotacion migra y mantiene resolucion; revocacion guardada', async () => {
  const dir = tempDir('agente-qaa-m4572-vault-');
  try {
    const service = makeService(dir, 'proj-a');
    const vault = (service as unknown as VaultInternals).vault;
    vault.set('jira-xray', 'token', 'valor-uno');
    vault.set('gitlab', 'token', 'valor-dos');
    expect(vault.resolve('jira-xray', 'token')).toBe('valor-uno');
    expect(vault.countByVersion(1)).toBe(2);
    // Revocar v1 con referentes → 409.
    expect(() => service.revokeKeyVersion(1, 'tester')).toThrow(/todavia cifra 2 secreto/);
    service.rotateIntegrationKeys('tester');
    expect(vault.resolve('jira-xray', 'token')).toBe('valor-uno');
    expect(vault.resolve('gitlab', 'token')).toBe('valor-dos');
    expect(vault.countByVersion(1)).toBe(0);
    expect(vault.countByVersion(2)).toBe(2);
    const revoked = service.revokeKeyVersion(1, 'admin');
    expect((revoked.revoked as { status: string }).status).toBe('REVOKED');

    const status = service.keyManagementStatus();
    expect((status.envelope as { external: boolean }).external).toBe(false);
    expect(JSON.stringify(status)).not.toContain('valor-uno');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('4. aislamiento por proyecto: vaults y claves separadas no se contaminan', async () => {
  const dir = tempDir('agente-qaa-m4572-iso-');
  try {
    const a = makeService(dir, 'proj-a');
    const b = makeService(dir, 'proj-b');
    (a as unknown as VaultInternals).vault.set('jira-xray', 'token', 'secreto-de-a');
    expect((a as unknown as VaultInternals).vault.resolve('jira-xray', 'token')).toBe('secreto-de-a');
    expect((b as unknown as VaultInternals).vault.resolve('jira-xray', 'token')).toBeNull();
    expect((b as unknown as VaultInternals).vault.count()).toBe(0);
    void readFileSync;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. KMS por CLI: sin binario disponible es fail-closed (NOT VERIFIED, no simulado)', async () => {
  const dir = tempDir('agente-qaa-m4572-kms-');
  try {
    const provider = new LocalKeyProvider(join(dir, 'keys'));
    const backend = new KmsCliBackend({ bin: join(dir, 'kms-inexistente'), keyRef: 'projects/p/locations/l/keyRings/r/cryptoKeys/k' });
    const health = backend.health();
    expect(health.available).toBe(false);
    expect(health.external).toBe(true);
    const cipher = new EnvelopeCipher(backend, provider);
    expect(() => cipher.encrypt('no-debe-cifrar')).toThrow(/KMS CLI/);
    writeFileSync(join(dir, '.keep'), '', 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('6. claves invalidas y store corrupto: errores tipados sin plaintext', async () => {
  const dir = tempDir('agente-qaa-m4572-invalid-');
  try {
    expect(() => new LocalKeyProvider(join(dir, 'k1'), 'aGVsbG8=')).toThrow(/32 bytes/);
    const corrupt = join(dir, 'k2');
    mkdirSync(corrupt, { recursive: true });
    writeFileSync(join(corrupt, 'keys.json'), 'no-json{', 'utf8');
    const provider = new LocalKeyProvider(corrupt);
    expect(provider.health().available).toBe(false);
    const cipher = new EnvelopeCipher(new LocalKekBackend(provider), provider);
    const entry: EnvelopeEntry = {
      iv: Buffer.alloc(12).toString('base64'),
      tag: Buffer.alloc(16).toString('base64'),
      ciphertext: Buffer.from('x').toString('base64'),
      key_version: 1,
    };
    expect(() => cipher.decrypt(entry)).toThrow(/no disponible|integridad/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
