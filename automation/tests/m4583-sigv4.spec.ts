/**
 * M-45.8.3 (F-01) - CloudWatch con firma AWS SigV4 real.
 * Reproduce el defecto previo (`x-api-key` inventado, sin firma) contra un
 * servidor local que **verifica** la firma SigV4 (recalcula HMAC con el secreto
 * esperado). No es AWS real: demuestra el mecanismo criptografico del probe.
 */
import { test, expect } from '@playwright/test';
import { createHash, createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EnterpriseIntegrationService, signCloudWatchRequest } from '../integrations/enterprise/enterprise-service.js';
import { IntegrationManager } from '../integrations/integration-manager.js';

const ACCESS_KEY = 'AKIAEXAMPLE1234567';
const SECRET_KEY = 'test-secret-key-para-sigv4-local';

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

interface AwsLikeServer { server: Server; baseUrl: string; lastAuth: string | null }

async function startAwsLike(): Promise<AwsLikeServer> {
  const state: AwsLikeServer = { server: undefined as unknown as Server, baseUrl: '', lastAuth: null };
  state.server = createServer((req, res) => {
    const auth = (req.headers.authorization as string | undefined) ?? null;
    state.lastAuth = auth;
    if (!auth || !auth.startsWith('AWS4-HMAC-SHA256')) { res.writeHead(401); res.end('{}'); return; }
    const amzDate = String(req.headers['x-amz-date'] ?? '');
    const target = String(req.headers['x-amz-target'] ?? '');
    const host = String(req.headers.host ?? '');
    const region = 'us-east-1';
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = createHash('sha256').update('').digest('hex');
    const headers: Record<string, string> = {
      host,
      'x-amz-date': amzDate,
      'x-amz-target': target,
      'content-type': String(req.headers['content-type'] ?? ''),
    };
    const names = Object.keys(headers).sort();
    const canonicalHeaders = names.map((n) => `${n}:${headers[n]}\n`).join('');
    const canonicalRequest = ['GET', '/', '', canonicalHeaders, names.join(';'), payloadHash].join('\n');
    const scope = `${dateStamp}/${region}/logs/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n');
    const kSigning = hmac(hmac(hmac(hmac(`AWS4${SECRET_KEY}`, dateStamp), region), 'logs'), 'aws4_request');
    const expected = hmac(kSigning, stringToSign).toString('hex');
    const signature = /Signature=([0-9a-f]+)/.exec(auth)?.[1] ?? '';
    if (signature !== expected) { res.writeHead(403); res.end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ logGroups: [] }));
  });
  await new Promise<void>((resolvePromise) => state.server.listen(0, '127.0.0.1', resolvePromise));
  const address = state.server.address();
  if (!address || typeof address === 'string') throw new Error('aws-like sin direccion');
  state.baseUrl = `http://127.0.0.1:${address.port}`;
  return state;
}

test.describe.configure({ mode: 'serial' });

test('1. signCloudWatchRequest produce Authorization SigV4 bien formada', async () => {
  const headers = signCloudWatchRequest({
    url: 'https://logs.us-east-1.amazonaws.com/',
    region: 'us-east-1',
    accessKeyId: ACCESS_KEY,
    secretAccessKey: SECRET_KEY,
    now: new Date('2026-12-16T10:00:00Z'),
  });
  expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE1234567\/20261216\/us-east-1\/logs\/aws4_request, SignedHeaders=/);
  expect(headers.authorization).toContain('Signature=');
  expect(headers['x-amz-target']).toContain('DescribeLogGroups');
  expect(JSON.stringify(headers)).not.toContain(SECRET_KEY);
});

test('2. probe CloudWatch autentica con SigV4 valida (AUTHENTICATED) y rechaza secreto incorrecto', async () => {
  const aws = await startAwsLike();
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4583-sigv4-'));
  try {
    const service = new EnterpriseIntegrationService({
      rootDir: join(dir, 'enterprise'),
      projectId: 'PROJ-M4583',
      repoRoot: process.cwd(),
      integrations: new IntegrationManager({ rootDir: join(dir, 'integrations') }),
    });
    service.configure('cloudwatch', {
      name: 'cw-local',
      config: { base_url: aws.baseUrl, region: 'us-east-1', log_group: '/qantera/test' },
      secrets: { CLOUDWATCH_ACCESS_KEY: ACCESS_KEY, CLOUDWATCH_SECRET_KEY: SECRET_KEY },
    }, 'tester');
    const ok = await service.testConnection('cloudwatch', 'tester');
    expect(ok.state).toBe('AUTHENTICATED');
    expect(aws.lastAuth ?? '').toContain('AWS4-HMAC-SHA256');
    expect(JSON.stringify(ok)).not.toContain(SECRET_KEY);

    // Secreto incorrecto → el verificador local rechaza (403) y el estado no es autenticado.
    service.configure('cloudwatch', {
      name: 'cw-local',
      config: { base_url: aws.baseUrl, region: 'us-east-1', log_group: '/qantera/test' },
      secrets: { CLOUDWATCH_ACCESS_KEY: ACCESS_KEY, CLOUDWATCH_SECRET_KEY: 'secreto-equivocado' },
    }, 'tester');
    const denied = await service.testConnection('cloudwatch', 'tester');
    expect(denied.state).not.toBe('AUTHENTICATED');
    expect(denied.state).not.toBe('CONNECTED');
    expect(JSON.stringify(denied)).not.toContain('secreto-equivocado');
  } finally {
    await new Promise<void>((resolvePromise) => aws.server.close(() => resolvePromise()));
    rmSync(dir, { recursive: true, force: true });
  }
});
