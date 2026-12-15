#!/usr/bin/env node
/**
 * M-32 - Servidor estatico del Dashboard.
 *
 * Sirve solo index.html/styles.css y los modulos compilados del Dashboard. No
 * accede a stores QA ni a la API: el navegador habla con M-31 mediante el
 * cliente versionado.
 */
import { createServer, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';

export interface DashboardServerOptions {
  host?: string;
  port?: number;
  repoRoot?: string;
  publicDir?: string;
  distDir?: string;
  /** M-43 (Fase F): TLS opcional del propio proceso (rutas relativas a repoRoot). */
  tls?: { certPath: string; keyPath: string; caPath?: string };
}

export interface DashboardServerAddress {
  host: string;
  port: number;
  base_url: string;
}

export interface DashboardServer {
  server: Server;
  start: () => Promise<DashboardServerAddress>;
  stop: () => Promise<void>;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function inside(child: string, parent: string): boolean {
  const rel = resolve(child).slice(resolve(parent).length);
  return resolve(child) === resolve(parent) || (rel.startsWith(sep) && !rel.includes('..'));
}

export function createDashboardServer(options: DashboardServerOptions = {}): DashboardServer {
  const repoRoot = resolve(options.repoRoot ?? process.cwd());
  const publicDir = resolve(options.publicDir ?? join(repoRoot, 'automation', 'dashboard'));
  const distDir = resolve(options.distDir ?? join(repoRoot, 'automation', '.dist', 'dashboard'));
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 0;

  const handler = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): void => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('cross-origin-opener-policy', 'same-origin');
    if ((req.socket as { encrypted?: boolean }).encrypted) {
      res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader(
      'content-security-policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'METHOD_NOT_ALLOWED' }));
      return;
    }
    let file: string;
    if (pathname === '/' || pathname === '/index.html') file = join(publicDir, 'index.html');
    else if (pathname === '/styles.css') file = join(publicDir, 'styles.css');
    else if (pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    else if (pathname.endsWith('.js')) file = join(distDir, normalize(pathname.replace(/^\/+/, '')));
    else file = join(publicDir, normalize(pathname.replace(/^\/+/, '')));

    if ((!inside(file, publicDir) && !inside(file, distDir)) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'NOT_FOUND', path: pathname }));
      return;
    }
    const body = readFileSync(file);
    res.writeHead(200, {
      'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'content-length': body.length,
    });
    if (req.method === 'HEAD') res.end();
    else res.end(body);
  };
  const tls = options.tls;
  const server: Server = tls
    ? createHttpsServer({
      key: readFileSync(resolve(repoRoot, tls.keyPath)),
      cert: readFileSync(resolve(repoRoot, tls.certPath)),
      ...(tls.caPath ? { ca: readFileSync(resolve(repoRoot, tls.caPath)) } : {}),
    }, handler)
    : createServer(handler);

  return {
    server,
    start: async () => {
      await new Promise<void>((resolvePromise, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolvePromise());
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Direccion invalida del Dashboard');
      return { host, port: address.port, base_url: `${tls ? 'https' : 'http'}://${host}:${address.port}` };
    },
    stop: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
    },
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let host = '127.0.0.1';
  let port = 3100;
  let tlsCert = '';
  let tlsKey = '';
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--host') host = args[++i];
    else if (args[i] === '--port') port = Number(args[++i]);
    else if (args[i] === '--tls-cert') tlsCert = args[++i];
    else if (args[i] === '--tls-key') tlsKey = args[++i];
    else if (args[i] === '--help' || args[i] === '-h') {
      console.log('Uso: node automation/.dist/dashboard/server.js [--host 127.0.0.1] [--port 3100] [--tls-cert certificado.pem --tls-key clave.pem]');
      return;
    }
  }
  if (Boolean(tlsCert) !== Boolean(tlsKey)) {
    console.error('[M-32] --tls-cert y --tls-key deben indicarse juntos');
    process.exitCode = 2;
    return;
  }
  const dashboard = createDashboardServer({
    host,
    port,
    ...(tlsCert && tlsKey ? { tls: { certPath: tlsCert, keyPath: tlsKey } } : {}),
  });
  const address = await dashboard.start();
  console.log(`[M-32] Dashboard en ${address.base_url}`);
  console.log('[M-32] Ingresa la API key de M-31 en el navegador; no se persiste.');
  const shutdown = async (): Promise<void> => { await dashboard.stop(); process.exitCode = 0; };
  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
}

if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  main().catch((error) => {
    console.error(`[M-32] ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  });
}
