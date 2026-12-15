/** M-32 - Definicion de navegacion del Dashboard. */

export type RouteId =
  | 'overview'
  | 'workspace'
  | 'control-center'
  | 'projects'
  | 'applications'
  | 'test-management'
  | 'missions'
  | 'executions'
  | 'automations'
  | 'agents'
  | 'agent-evaluation'
  | 'skills'
  | 'memory'
  | 'evals'
  | 'metrics'
  | 'quality'
  | 'insights'
  | 'studio'
  | 'observability'
  | 'traceability'
  | 'integrations'
  | 'pipelines'
  | 'budgets'
  | 'approvals'
  | 'admin'
  | 'security'
  | 'audit'
  | 'audit-center'
  | 'configuration';

export interface RouteDefinition {
  id: RouteId;
  label: string;
  hash: string;
  icon: string;
  description: string;
  permission?: string;
}

export const ROUTES: RouteDefinition[] = [
  { id: 'overview', label: 'Inicio', hash: '#/overview', icon: '◉', description: 'Resumen general del ecosistema', permission: 'project:read' },
  { id: 'workspace', label: 'Workspace', hash: '#/workspace', icon: '⌗', description: 'Espacio operativo de misiones, tareas y agentes', permission: 'mission:read' },
  { id: 'control-center', label: 'Centro de control', hash: '#/control-center', icon: '▶', description: 'Modos manual, visual y autonomo', permission: 'agent:read' },
  { id: 'projects', label: 'Proyectos', hash: '#/projects', icon: '▦', description: 'Proyectos autorizados, salud y configuracion', permission: 'project:read' },
  { id: 'applications', label: 'Aplicaciones y entornos', hash: '#/applications', icon: '▣', description: 'Aplicaciones objetivo, URLs y entornos', permission: 'catalog:read' },
  { id: 'test-management', label: 'Suites y casos', hash: '#/test-management', icon: '☰', description: 'Suites, casos de prueba y ejecucion visual M-27', permission: 'catalog:read' },
  { id: 'missions', label: 'Misiones', hash: '#/missions', icon: '◈', description: 'Misiones M-26, progreso y tareas', permission: 'mission:read' },
  { id: 'executions', label: 'Ejecuciones', hash: '#/executions', icon: '▶', description: 'Ejecuciones QA, casos y evidencias', permission: 'execution:read' },
  { id: 'automations', label: 'Automatizaciones', hash: '#/automations', icon: '⚙', description: 'Automatizaciones M-20/M-28', permission: 'automation:read' },
  { id: 'agents', label: 'Agentes', hash: '#/agents', icon: '⚉', description: 'Catalogo, permisos, tareas e historial de agentes', permission: 'agent:read' },
  { id: 'agent-evaluation', label: 'Evaluacion de agentes', hash: '#/agent-evaluation', icon: '◉', description: 'Datasets, runs, comparacion, propuestas y rollback', permission: 'agent-eval:read' },
  { id: 'skills', label: 'Skills y MCP', hash: '#/skills', icon: '⌘', description: 'Skills, adaptadores y servidores MCP', permission: 'skill:read' },
  { id: 'memory', label: 'Memoria y conocimiento', hash: '#/memory', icon: '◫', description: 'Memoria M-12, conocimiento M-18/M-19 y flakiness M-29', permission: 'memory:read' },
  { id: 'evals', label: 'EVALS', hash: '#/evals', icon: '◇', description: 'Evaluacion y mejora de agentes', permission: 'evals:read' },
  { id: 'metrics', label: 'Metricas y calidad', hash: '#/metrics', icon: '▤', description: 'Metricas, tendencias y alertas', permission: 'metrics:read' },
  { id: 'quality', label: 'Alertas y calidad', hash: '#/quality', icon: '⚠', description: 'Alertas continuas, reglas y acciones controladas', permission: 'quality:read' },
  { id: 'insights', label: 'Insights de calidad', hash: '#/insights', icon: '✧', description: 'Calidad por aplicacion/entorno/suite, tendencias, flakiness y evidencias', permission: 'metrics:read' },
  { id: 'studio', label: 'Studio QA', hash: '#/studio', icon: '⌘', description: 'Planes, requisitos, plantillas, datos de prueba, defectos e inteligencia', permission: 'catalog:read' },
  { id: 'observability', label: 'Observabilidad', hash: '#/observability', icon: '◎', description: 'Eventos, salud y actividad', permission: 'event:read' },
  { id: 'traceability', label: 'Trazabilidad', hash: '#/traceability', icon: '⇄', description: 'Cadena de trazabilidad y evidencias', permission: 'trace:read' },
  { id: 'integrations', label: 'Integraciones', hash: '#/integrations', icon: '⌁', description: 'Adaptadores M-25 y su estado', permission: 'integration:read' },
  { id: 'pipelines', label: 'CI/CD', hash: '#/pipelines', icon: '⇥', description: 'Pipelines, quality gates y artefactos', permission: 'pipeline:read' },
  { id: 'budgets', label: 'Presupuestos', hash: '#/budgets', icon: '◱', description: 'Presupuestos, consumo y replanificaciones', permission: 'budget:read' },
  { id: 'approvals', label: 'Aprobaciones', hash: '#/approvals', icon: '✓', description: 'Aprobaciones humanas M-26/M-30/M-34', permission: 'approval:read' },
  { id: 'admin', label: 'Administracion', hash: '#/admin', icon: '⚿', description: 'Usuarios, roles, API keys, sesiones y politicas', permission: 'users:read' },
  { id: 'security', label: 'Seguridad', hash: '#/security', icon: '◈', description: 'Politicas efectivas, matriz de agentes y eventos', permission: 'security:read' },
  { id: 'audit', label: 'Auditoria', hash: '#/audit', icon: '☰', description: 'Registro de acciones de la API', permission: 'audit:read' },
  { id: 'audit-center', label: 'Centro de auditoria', hash: '#/audit-center', icon: '▣', description: 'Paquetes, integridad, controles y retencion', permission: 'audit:read' },
  { id: 'configuration', label: 'Configuracion', hash: '#/configuration', icon: '⚒', description: 'Configuracion segura y estado operativo', permission: 'config:read' },
];

export function routeById(id: string): RouteDefinition | undefined {
  return ROUTES.find((route) => route.id === id);
}

export function routeFromHash(hash: string): RouteDefinition {
  const id = hash.replace(/^#\/?/, '').split('/')[0] || 'overview';
  return routeById(id) ?? ROUTES[0];
}
