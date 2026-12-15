/**
 * M-31 - Reserva de puertos entre workers de Playwright.
 *
 * `getFreePort()` por si solo tiene una carrera: dos workers pueden recibir el
 * mismo puerto y uno de los web servers falla. La reserva mantiene un lock por
 * puerto hasta que el test termine de usarlo. No cambia ningun test: solo evita
 * colisiones de infraestructura entre procesos paralelos.
 */
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';

const LOCK_DIR = join(tmpdir(), 'agente-qaa-port-locks');
const STALE_MS = 30 * 60 * 1000;

export interface PortReservation {
  port: number;
  release: () => void;
}

function bindFreePort(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('No se pudo obtener un puerto libre')));
        return;
      }
      resolvePort({
        port: address.port,
        close: () => new Promise<void>((resolveClose) => server.close(() => resolveClose())),
      });
    });
  });
}

function tryLock(port: number): number | undefined {
  const file = join(LOCK_DIR, `port-${port}.lock`);
  try {
    const fd = openSync(file, 'wx');
    writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    return fd;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as { at?: string };
      const at = data.at ? new Date(data.at).getTime() : 0;
      if (!at || Date.now() - at > STALE_MS) unlinkSync(file);
    } catch {
      // Lock ilegible: se deja intacto para no pisar otro worker.
    }
    return undefined;
  }
}

/** Reserva un puerto unico entre procesos. Liberar siempre al finalizar. */
export async function reservePort(): Promise<PortReservation> {
  mkdirSync(LOCK_DIR, { recursive: true });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const bound = await bindFreePort();
    const fd = tryLock(bound.port);
    await bound.close();
    if (fd !== undefined) {
      let released = false;
      const file = join(LOCK_DIR, `port-${bound.port}.lock`);
      return {
        port: bound.port,
        release: () => {
          if (released) return;
          released = true;
          try { closeSync(fd); } catch { /* ya cerrado */ }
          try { unlinkSync(file); } catch { /* ya liberado */ }
        },
      };
    }
  }
  throw new Error('No se pudo reservar un puerto unico tras 100 intentos');
}
