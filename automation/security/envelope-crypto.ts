/**
 * M-45.7.2 - Envelope encryption sobre KeyProvider (M-39/M-43).
 *
 * Hasta M-43 el vault cifraba directo con la clave maestra activa
 * (AES-256-GCM, IV 12B, tag 16B, `key_version` por entrada) y la rotacion
 * re-cifraba todo el vault. Este modulo agrega la envoltura clasica:
 *
 *   - DEK (data encryption key) efimera de 32 bytes POR SECRETO, cifrada con
 *     la KEK versionada del proveedor (wrap) y usada en AES-256-GCM para el
 *     dato. El material sensible (DEK en claro) solo vive en memoria.
 *   - Rotar KEK = re-envolver DEKs (sin tocar el ciphertext del dato),
 *     preservando la compatibilidad: las entradas legacy (sin `dek_*`) se
 *     descifran por la via historica y se migran a envelope al re-envolver.
 *   - El provider local/ENV sigue siendo el unico verificable sin
 *     infraestructura externa; un KMS externo se inyecta como `ExternalKekBackend`
 *     (wrap/unwrap remotos) sin que el material de la KEK toque este proceso
 *     en ese modo. Sin credenciales/CLI de KMS aqui, ese modo queda
 *     NOT VERIFIED (fail-closed en `KmsCliBackend` si el CLI no responde).
 *
 * Formato v2 (aditivo, retrocompatible con v1):
 *   { iv, tag, ciphertext, key_version, dek_wrapped, dek_iv, dek_tag, envelope: 2 }
 * Formato v1 (legacy, lectura): { iv, tag, ciphertext, key_version }
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';

import { KeyProviderError, type KeyProvider } from './key-provider.js';

export interface EnvelopeEntry {
  iv: string;
  tag: string;
  ciphertext: string;
  key_version: number;
  envelope?: number;
  dek_wrapped?: string;
  dek_iv?: string;
  dek_tag?: string;
}

export class EnvelopeError extends Error {
  constructor(readonly code: 'INTEGRITY' | 'PROVIDER_UNAVAILABLE' | 'INVALID_ENTRY', message: string) {
    super(message);
    this.name = 'EnvelopeError';
  }
}

/**
 * Backend de envoltura desacoplado: envuelve/desen envuelve DEKs con la KEK
 * de una version. El backend local deriva la KEK del KeyProvider (material
 * en este proceso, modo desarrollo). Un KMS real delega a su API/CLI y la
 * KEK nunca sale del HSM/KMS.
 */
export interface KekBackend {
  readonly backend_id: string;
  readonly external: boolean;
  wrap(dek: Buffer, version: number): { wrapped: Buffer; iv: Buffer; tag: Buffer };
  unwrap(wrapped: Buffer, iv: Buffer, tag: Buffer, version: number): Buffer;
  health(): { available: boolean; backend: string; external: boolean; active_version: number | null; error?: string };
}

/** Backend local: KEK = clave del KeyProvider (LOCAL_FILE/ENV). Desarrollo. */
export class LocalKekBackend implements KekBackend {
  readonly backend_id = 'LOCAL_KEK';
  readonly external = false;

  constructor(private readonly provider: KeyProvider) {}

  wrap(dek: Buffer, version: number): { wrapped: Buffer; iv: Buffer; tag: Buffer } {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.provider.getKey(version), iv);
    const wrapped = Buffer.concat([cipher.update(dek), cipher.final()]);
    return { wrapped, iv, tag: cipher.getAuthTag() };
  }

  unwrap(wrapped: Buffer, iv: Buffer, tag: Buffer, version: number): Buffer {
    const decipher = createDecipheriv('aes-256-gcm', this.provider.getKey(version), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(wrapped), decipher.final()]);
  }

  health() {
    const h = this.provider.health();
    return { available: h.available, backend: this.backend_id, external: this.external, active_version: h.active_version, error: h.error };
  }
}

export interface KmsCliBackendOptions {
  /** Binario del CLI del proveedor (aws/gcloud/az/vault). Obligatorio explicito. */
  bin: string;
  /** Geo/key destino segun proveedor (ej. direccion de clave KMS, vault path). */
  keyRef: string;
  prefixArgs?: string[];
  timeoutMs?: number;
}

/**
 * Backend KMS por CLI (sin SDK ni dependencias nuevas). El contrato exacto por
 * proveedor (aws kms encrypt/decrypt, gcloud kms, az keyvault, vault transit)
 * difiere; este adaptador implementa el intercambio generico por stdin/stdout:
 *   wrap:   `<bin> <prefix...> wrap --key <keyRef> --key-version <n>`
 *           stdin = DEK base64 → stdout = blob base64 (una linea)
 *   unwrap: `<bin> … unwrap --key <keyRef> --key-version <n>`
 *           stdin = blob base64 → stdout = DEK base64
 * Sin un CLI real instalado/configurado en el entorno, `health()` es false y
 * `wrap/unwrap` lanzan `PROVIDER_UNAVAILABLE` (fail-closed). **No verificado**
 * contra ningun KMS/HSM real en este entorno (sin CLIs ni credenciales).
 */
export class KmsCliBackend implements KekBackend {
  readonly backend_id = 'KMS_CLI';
  readonly external = true;
  private readonly bin: string;
  private readonly keyRef: string;
  private readonly prefixArgs: string[];
  private readonly timeoutMs: number;
  private availabilityCache: boolean | null = null;

  constructor(options: KmsCliBackendOptions) {
    this.bin = options.bin;
    this.keyRef = options.keyRef;
    this.prefixArgs = options.prefixArgs ?? [];
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  private run(op: 'wrap' | 'unwrap', version: number, inputB64: string): string {
    let res;
    try {
      res = spawnSync(this.bin, [...this.prefixArgs, op, '--key', this.keyRef, '--key-version', String(version)], {
        encoding: 'utf8',
        input: inputB64,
        timeout: this.timeoutMs,
        shell: false,
        windowsHide: true,
      });
    } catch (error) {
      throw new EnvelopeError('PROVIDER_UNAVAILABLE', `KMS CLI no ejecutable (${this.bin}): ${error instanceof Error ? error.message : String(error)}`);
    }
    if (res.error || res.status !== 0) {
      throw new EnvelopeError('PROVIDER_UNAVAILABLE', `KMS CLI ${op} fallo (exit ${res.status ?? 'sin-status'}): ${(res.stderr ?? '').trim().slice(0, 300)}`);
    }
    const out = (res.stdout ?? '').trim().split(/\r?\n/).filter(Boolean).pop() ?? '';
    if (!out) throw new EnvelopeError('PROVIDER_UNAVAILABLE', `KMS CLI ${op} sin salida`);
    return out;
  }

  wrap(dek: Buffer, version: number): { wrapped: Buffer; iv: Buffer; tag: Buffer } {
    const wrapped = Buffer.from(this.run('wrap', version, dek.toString('base64')), 'base64');
    // El blob opaco del KMS ya contiene su IV/tag internos; se fijan ceros
    // de longitud estandar solo para conservar el formato de la entrada.
    return { wrapped, iv: Buffer.alloc(12), tag: Buffer.alloc(16) };
  }

  unwrap(wrapped: Buffer, _iv: Buffer, _tag: Buffer, version: number): Buffer {
    const dekB64 = this.run('unwrap', version, wrapped.toString('base64'));
    const dek = Buffer.from(dekB64, 'base64');
    if (dek.length !== 32) throw new EnvelopeError('INTEGRITY', 'La DEK devuelta por el KMS no tiene 32 bytes');
    return dek;
  }

  health() {
    if (this.availabilityCache === null) {
      try {
        const res = spawnSync(this.bin, [...this.prefixArgs, '--version'], { encoding: 'utf8', timeout: this.timeoutMs, windowsHide: true });
        this.availabilityCache = res.status === 0;
      } catch {
        this.availabilityCache = false;
      }
    }
    return { available: this.availabilityCache, backend: this.backend_id, external: true, active_version: null as number | null };
  }
}

export class EnvelopeCipher {
  constructor(private readonly backend: KekBackend, private readonly kekProvider: KeyProvider) {}

  get backendId(): string {
    return this.backend.backend_id;
  }

  /** Cifra un secreto con DEK efimera envuelta por la KEK activa. */
  encrypt(value: string): EnvelopeEntry {
    const version = this.kekProvider.activeVersion();
    const dek = randomBytes(32);
    try {
      const dataIv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', dek, dataIv);
      const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      const wrapped = this.backend.wrap(dek, version);
      return {
        iv: dataIv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
        key_version: version,
        envelope: 2,
        dek_wrapped: wrapped.wrapped.toString('base64'),
        dek_iv: wrapped.iv.toString('base64'),
        dek_tag: wrapped.tag.toString('base64'),
      };
    } finally {
      dek.fill(0);
    }
  }

  /** Descifra entradas v1 (legacy) y v2 (envelope). Lanza INTEGRITY si el tag no verifica. */
  decrypt(entry: EnvelopeEntry): string {
    if (!entry || typeof entry.iv !== 'string' || typeof entry.tag !== 'string' || typeof entry.ciphertext !== 'string'
      || !Number.isInteger(entry.key_version) || entry.key_version < 1) {
      throw new EnvelopeError('INVALID_ENTRY', 'Entrada de vault incompleta');
    }
    try {
      if (entry.envelope === 2) {
        if (!entry.dek_wrapped || !entry.dek_iv || !entry.dek_tag) {
          throw new EnvelopeError('INVALID_ENTRY', 'Entrada envelope v2 sin material de DEK');
        }
        const dek = this.backend.unwrap(
          Buffer.from(entry.dek_wrapped, 'base64'),
          Buffer.from(entry.dek_iv, 'base64'),
          Buffer.from(entry.dek_tag, 'base64'),
          entry.key_version,
        );
        try {
          const decipher = createDecipheriv('aes-256-gcm', dek, Buffer.from(entry.iv, 'base64'));
          decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
          return Buffer.concat([decipher.update(Buffer.from(entry.ciphertext, 'base64')), decipher.final()]).toString('utf8');
        } finally {
          dek.fill(0);
        }
      }
      const decipher = createDecipheriv('aes-256-gcm', this.kekProvider.getKey(entry.key_version), Buffer.from(entry.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(entry.ciphertext, 'base64')), decipher.final()]).toString('utf8');
    } catch (error) {
      if (error instanceof EnvelopeError) throw error;
      if (error instanceof KeyProviderError) {
        throw new EnvelopeError('PROVIDER_UNAVAILABLE', `Clave KEK v${entry.key_version} no disponible: ${error.message}`);
      }
      throw new EnvelopeError('INTEGRITY', `Descifrado fallido (integridad): ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Re-envuelve una entrada con la KEK activa: para v1 descifra y re-cifra el
   * dato con DEK nueva (migracion); para v2 solo re-envuelve la misma DEK.
   * Devuelve la entrada nueva sin mutar la original.
   */
  rewrap(entry: EnvelopeEntry): EnvelopeEntry {
    if (entry.envelope === 2) {
      const dek = this.backend.unwrap(
        Buffer.from(entry.dek_wrapped as string, 'base64'),
        Buffer.from(entry.dek_iv as string, 'base64'),
        Buffer.from(entry.dek_tag as string, 'base64'),
        entry.key_version,
      );
      try {
        const version = this.kekProvider.activeVersion();
        const wrapped = this.backend.wrap(dek, version);
        return {
          ...entry,
          key_version: version,
          dek_wrapped: wrapped.wrapped.toString('base64'),
          dek_iv: wrapped.iv.toString('base64'),
          dek_tag: wrapped.tag.toString('base64'),
        };
      } finally {
        dek.fill(0);
      }
    }
    return this.encrypt(this.decrypt(entry));
  }

  health(): { available: boolean; backend: string; external: boolean; active_version: number | null; error?: string } {
    return this.backend.health();
  }
}
