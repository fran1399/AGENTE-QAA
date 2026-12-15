/**
 * M-39 - Abstraccion de proveedores de claves.
 *
 * El core no depende de un KMS/HSM concreto. LocalKeyProvider es el proveedor
 * disponible y verificable localmente; un proveedor externo debera implementar
 * la misma interfaz y demostrarse con un servicio autorizado.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface KeyVersionInfo {
  version: number;
  status: 'ACTIVE' | 'RETIRED' | 'REVOKED';
  created_at: string;
  created_by: string;
  source: 'LOCAL_FILE' | 'ENV';
  revoked_at?: string;
  revoked_by?: string;
}

export interface KeyProvider {
  readonly provider_id: string;
  readonly external: boolean;
  activeVersion(): number;
  getKey(version: number): Buffer;
  listVersions(): KeyVersionInfo[];
  rotate(actor: string): { from: number; to: number };
  revoke(version: number, actor: string): KeyVersionInfo;
  health(): { available: boolean; provider: string; external: boolean; active_version: number | null; versions: number; error?: string };
}

interface KeyFile { schema_version: 1; versions: Array<KeyVersionInfo & { key_base64?: string }>; updated_at: string }

export class KeyProviderError extends Error {
  constructor(readonly code: 'KEY_NOT_FOUND' | 'KEY_UNAVAILABLE' | 'INVALID_KEY' | 'CONFLICT', message: string) {
    super(message); this.name = 'KeyProviderError';
  }
}

export class LocalKeyProvider implements KeyProvider {
  readonly provider_id = 'LOCAL_FILE';
  readonly external = false;
  private readonly file: string;

  constructor(rootDir: string, private readonly envKey?: string) {
    mkdirSync(rootDir, { recursive: true });
    this.file = join(resolve(rootDir), 'keys.json');
    if (!existsSync(this.file)) {
      const at = new Date().toISOString();
      const data: KeyFile = {
        schema_version: 1,
        versions: [{
          version: 1, status: 'ACTIVE', created_at: at, created_by: 'system',
          source: envKey ? 'ENV' : 'LOCAL_FILE',
          ...(envKey ? {} : { key_base64: randomBytes(32).toString('base64') }),
        }],
        updated_at: at,
      };
      if (envKey && Buffer.from(envKey, 'base64').length !== 32) throw new KeyProviderError('INVALID_KEY', 'QAA_INTEGRATION_MASTER_KEY debe ser 32 bytes base64');
      this.write(data);
    }
  }

  private read(): KeyFile {
    try { return JSON.parse(readFileSync(this.file, 'utf8')) as KeyFile; }
    catch { throw new KeyProviderError('KEY_UNAVAILABLE', 'No se pudo leer el store de claves local'); }
  }

  private write(data: KeyFile): void {
    data.updated_at = new Date().toISOString();
    const temp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8');
    renameSync(temp, this.file);
  }

  activeVersion(): number {
    const active = this.read().versions.filter((v) => v.status === 'ACTIVE').sort((a, b) => b.version - a.version)[0];
    if (!active) throw new KeyProviderError('KEY_NOT_FOUND', 'No hay clave activa');
    return active.version;
  }

  getKey(version: number): Buffer {
    const entry = this.read().versions.find((v) => v.version === version);
    if (!entry || entry.status === 'REVOKED') throw new KeyProviderError('KEY_NOT_FOUND', `Clave no disponible: v${version}`);
    if (entry.source === 'ENV') {
      if (!this.envKey) throw new KeyProviderError('KEY_UNAVAILABLE', 'La clave proviene de una variable de entorno ausente');
      return Buffer.from(this.envKey, 'base64');
    }
    if (!entry.key_base64) throw new KeyProviderError('KEY_UNAVAILABLE', `Clave v${version} sin material`);
    return Buffer.from(entry.key_base64, 'base64');
  }

  listVersions(): KeyVersionInfo[] {
    return this.read().versions.map(({ key_base64: _key, ...info }) => info).sort((a, b) => a.version - b.version);
  }

  rotate(actor: string): { from: number; to: number } {
    const data = this.read();
    const from = this.activeVersion();
    for (const version of data.versions) if (version.status === 'ACTIVE') version.status = 'RETIRED';
    const to = Math.max(...data.versions.map((v) => v.version)) + 1;
    data.versions.push({
      version: to, status: 'ACTIVE', created_at: new Date().toISOString(), created_by: actor,
      source: 'LOCAL_FILE', key_base64: randomBytes(32).toString('base64'),
    });
    this.write(data);
    return { from, to };
  }

  /**
   * M-43: revocacion controlada. Borra el material de la version y la marca
   * REVOKED (getKey la rechaza). No revoca la unica version ACTIVE: hay que
   * rotar antes. La proteccion frente a secretos aun cifrados con esa version
   * vive en la capa vault (EnterpriseIntegrationService.revokeKeyVersion).
   */
  revoke(version: number, actor: string): KeyVersionInfo {
    const data = this.read();
    const entry = data.versions.find((v) => v.version === version);
    if (!entry) throw new KeyProviderError('KEY_NOT_FOUND', `Clave no encontrada: v${version}`);
    if (entry.status === 'REVOKED') throw new KeyProviderError('CONFLICT', `La clave v${version} ya esta revocada`);
    const activeCount = data.versions.filter((v) => v.status === 'ACTIVE').length;
    if (entry.status === 'ACTIVE' && activeCount <= 1) {
      throw new KeyProviderError('CONFLICT', 'No se puede revocar la unica clave activa; rote primero');
    }
    entry.status = 'REVOKED';
    entry.revoked_at = new Date().toISOString();
    entry.revoked_by = actor;
    delete entry.key_base64;
    this.write(data);
    const { key_base64: _key, ...info } = entry;
    return info;
  }

  health() {
    try {
      return { available: true, provider: this.provider_id, external: false, active_version: this.activeVersion(), versions: this.listVersions().length };
    } catch (error) {
      return { available: false, provider: this.provider_id, external: false, active_version: null, versions: 0, error: error instanceof Error ? error.message : String(error) };
    }
  }
}
