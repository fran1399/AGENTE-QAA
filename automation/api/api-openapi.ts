/**
 * M-31 - Especificacion OpenAPI 3.1 generada desde la tabla de rutas real.
 * No duplica contratos: describe la envoltura normalizada y referencia los
 * recursos por nombre.
 */
import { API_VERSION } from './api-contracts.js';

export interface OpenApiRoute {
  method: 'GET' | 'POST';
  pattern: string;
  operation: string;
  summary: string;
  permission?: string;
  projectScoped?: boolean;
  risk?: 'LOW' | 'MEDIUM' | 'HIGH';
}

function openApiPath(pattern: string): string {
  return pattern.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function pathParameters(pattern: string): Array<{ name: string; in: 'path'; required: true; schema: { type: 'string' } }> {
  return [...pattern.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => ({
    name: m[1],
    in: 'path' as const,
    required: true as const,
    schema: { type: 'string' as const },
  }));
}

export function buildOpenApi(routes: OpenApiRoute[]): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of routes) {
    const path = openApiPath(route.pattern);
    const method = route.method.toLowerCase();
    paths[path] ??= {};
    paths[path][method] = {
      operationId: route.operation,
      summary: route.summary,
      tags: [route.operation.split('.')[0]],
      security: route.pattern === `/api/${API_VERSION}/health` ? [] : [{ bearerAuth: [] }],
      parameters: pathParameters(route.pattern),
      ...(route.method === 'POST'
        ? { requestBody: { required: false, content: { 'application/json': { schema: { type: 'object' } } } } }
        : {}),
      responses: {
        '200': {
          description: 'Respuesta normalizada',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ApiResponse' },
            },
          },
        },
        default: {
          description: 'Error normalizado',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ApiErrorResponse' },
            },
          },
        },
      },
      'x-qa-permission': route.permission ?? null,
      'x-qa-project-scoped': route.projectScoped ?? false,
      'x-qa-risk': route.risk ?? 'LOW',
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'AGENTE-QAA API central de servicios QA',
      version: '1.0.0',
      description: 'API de acceso a capacidades QA existentes. No reimplementa motores. Estados honestos: PASS/FAIL/BLOCKED/INCONCLUSIVE se informan sin transformacion. Integraciones remotas no verificadas se declaran como tales.',
      license: { name: 'Ver LICENSE del repositorio' },
    },
    servers: [{ url: 'http://127.0.0.1:3000' }],
    tags: [
      { name: 'projects' }, { name: 'missions' }, { name: 'executions' },
      { name: 'automations' }, { name: 'metrics' }, { name: 'traceability' },
      { name: 'evidences' }, { name: 'integrations' }, { name: 'approvals' },
      { name: 'pipelines' }, { name: 'events' }, { name: 'audit' },
    ],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'API key (local)' },
      },
      schemas: {
        ApiResponse: {
          type: 'object',
          required: ['api_version', 'request_id', 'data'],
          properties: {
            api_version: { const: API_VERSION },
            request_id: { type: 'string' },
            data: {},
            meta: { type: 'object' },
          },
        },
        ApiError: {
          type: 'object',
          required: ['code', 'message', 'retryable'],
          properties: {
            code: { type: 'string' },
            message: { type: 'string' },
            details: {},
            retryable: { type: 'boolean' },
          },
        },
        ApiErrorResponse: {
          type: 'object',
          required: ['api_version', 'request_id', 'error'],
          properties: {
            api_version: { const: API_VERSION },
            request_id: { type: 'string' },
            error: { $ref: '#/components/schemas/ApiError' },
          },
        },
      },
    },
    'x-qa-auth': 'API key Bearer local con hash SHA-256, roles y proyectos autorizados. No es identidad empresarial.',
    'x-qa-pagination': 'limit (1..500, default 50), offset >= 0. La respuesta incluye meta.pagination.',
  };
}
