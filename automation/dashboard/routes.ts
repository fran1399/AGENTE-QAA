/** M-32 - Definicion de navegacion del Dashboard. */

export type RouteId =
  | 'overview'
  | 'assistant'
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
  | 'configuration'
  | 'organizations'
  | 'onboarding'
  // M-56: recorrido diario en modo simple
  | 'new-job'
  | 'my-jobs'
  | 'results'
  | 'evidences';

export type DashboardMode = 'simple' | 'advanced';

/** M-55 - Agrupacion funcional de la navegacion (divulgacion progresiva). */
export type NavGroupId =
  | 'inicio'
  | 'asistente'
  | 'agentes'
  | 'trabajos'
  | 'herramientas'
  | 'calidad'
  | 'administracion';

export interface NavGroupDefinition {
  id: NavGroupId;
  label: string;
  icon: string;
  description: string;
}

export const NAV_GROUPS: NavGroupDefinition[] = [
  { id: 'inicio', label: 'Inicio', icon: '◉', description: 'Resumen y accesos rapidos' },
  { id: 'asistente', label: 'Asistente', icon: '✦', description: 'Pedir trabajo en lenguaje natural y dirigir agentes' },
  { id: 'agentes', label: 'Agentes', icon: '⚉', description: 'Directorio, administracion y evaluacion de agentes' },
  { id: 'trabajos', label: 'Trabajos', icon: '▶', description: 'Misiones, ejecuciones, pipelines y aprobaciones' },
  { id: 'herramientas', label: 'Herramientas', icon: '⌘', description: 'Skills, integraciones, aplicaciones y memoria' },
  { id: 'calidad', label: 'Calidad', icon: '▤', description: 'Metricas, evaluaciones, insights y trazabilidad' },
  { id: 'administracion', label: 'Administracion', icon: '⚿', description: 'Configuracion avanzada, seguridad, usuarios y auditoria' },
];

export interface RouteDefinition {
  id: RouteId;
  label: string;
  hash: string;
  icon: string;
  description: string;
  permission?: string;
  /** M-55: grupo funcional al que pertenece la seccion. */
  group: NavGroupId;
}

export const ROUTES: RouteDefinition[] = [
  { id: 'overview', label: 'Inicio', hash: '#/overview', icon: '◉', description: 'Resumen general del ecosistema', permission: 'project:read', group: 'inicio' },
  { id: 'assistant', label: 'Asistente IA', hash: '#/assistant', icon: '✦', description: 'Pedir una tarea en lenguaje natural y darle seguimiento', permission: 'agent:read', group: 'asistente' },
  { id: 'new-job', label: 'Nuevo trabajo', hash: '#/new-job', icon: '＋', description: 'Guía paso a paso para iniciar un trabajo', permission: 'project:read', group: 'trabajos' },
  { id: 'my-jobs', label: 'Mis trabajos', hash: '#/my-jobs', icon: '▤', description: 'Seguí y consultá todos tus trabajos', permission: 'mission:read', group: 'trabajos' },
  { id: 'results', label: 'Resultados', hash: '#/results', icon: '✓', description: 'Qué pasó, hallazgos y próximos pasos', permission: 'metrics:read', group: 'calidad' },
  { id: 'evidences', label: 'Evidencias', hash: '#/evidences', icon: '▣', description: 'Archivos y pruebas organizados por trabajo', permission: 'evidence:read', group: 'calidad' },
  { id: 'control-center', label: 'Centro de control', hash: '#/control-center', icon: '▶', description: 'Modos manual, visual y autonomo', permission: 'agent:read', group: 'asistente' },
  { id: 'agents', label: 'Agentes', hash: '#/agents', icon: '⚉', description: 'Catalogo, permisos, tareas e historial de agentes', permission: 'agent:read', group: 'agentes' },
  { id: 'agent-evaluation', label: 'Evaluacion de agentes', hash: '#/agent-evaluation', icon: '◉', description: 'Datasets, runs, comparacion, propuestas y rollback', permission: 'agent-eval:read', group: 'agentes' },
  { id: 'workspace', label: 'Workspace', hash: '#/workspace', icon: '⌗', description: 'Espacio operativo de misiones, tareas y agentes', permission: 'mission:read', group: 'trabajos' },
  { id: 'missions', label: 'Misiones', hash: '#/missions', icon: '◈', description: 'Misiones M-26, progreso y tareas', permission: 'mission:read', group: 'trabajos' },
  { id: 'executions', label: 'Ejecuciones', hash: '#/executions', icon: '▶', description: 'Ejecuciones QA, casos y evidencias', permission: 'execution:read', group: 'trabajos' },
  { id: 'pipelines', label: 'CI/CD', hash: '#/pipelines', icon: '⇥', description: 'Pipelines, quality gates y artefactos', permission: 'pipeline:read', group: 'trabajos' },
  { id: 'automations', label: 'Automatizaciones', hash: '#/automations', icon: '⚙', description: 'Automatizaciones M-20/M-28', permission: 'automation:read', group: 'trabajos' },
  { id: 'approvals', label: 'Aprobaciones', hash: '#/approvals', icon: '✓', description: 'Aprobaciones humanas M-26/M-30/M-34', permission: 'approval:read', group: 'trabajos' },
  { id: 'test-management', label: 'Suites y casos', hash: '#/test-management', icon: '☰', description: 'Suites, casos de prueba y ejecucion visual M-27', permission: 'catalog:read', group: 'herramientas' },
  { id: 'applications', label: 'Aplicaciones y entornos', hash: '#/applications', icon: '▣', description: 'Aplicaciones objetivo, URLs y entornos', permission: 'catalog:read', group: 'herramientas' },
  { id: 'skills', label: 'Skills y MCP', hash: '#/skills', icon: '⌘', description: 'Skills, adaptadores y servidores MCP', permission: 'skill:read', group: 'herramientas' },
  { id: 'integrations', label: 'Integraciones', hash: '#/integrations', icon: '⌁', description: 'Adaptadores M-25 y su estado', permission: 'integration:read', group: 'herramientas' },
  { id: 'memory', label: 'Memoria y conocimiento', hash: '#/memory', icon: '◫', description: 'Memoria M-12, conocimiento M-18/M-19 y flakiness M-29', permission: 'memory:read', group: 'herramientas' },
  { id: 'metrics', label: 'Metricas y calidad', hash: '#/metrics', icon: '▤', description: 'Metricas, tendencias y alertas', permission: 'metrics:read', group: 'calidad' },
  { id: 'quality', label: 'Alertas y calidad', hash: '#/quality', icon: '⚠', description: 'Alertas continuas, reglas y acciones controladas', permission: 'quality:read', group: 'calidad' },
  { id: 'insights', label: 'Insights de calidad', hash: '#/insights', icon: '✧', description: 'Calidad por aplicacion/entorno/suite, tendencias, flakiness y evidencias', permission: 'metrics:read', group: 'calidad' },
  { id: 'evals', label: 'EVALS', hash: '#/evals', icon: '◇', description: 'Evaluacion y mejora de agentes', permission: 'evals:read', group: 'calidad' },
  { id: 'studio', label: 'Studio QA', hash: '#/studio', icon: '⌘', description: 'Planes, requisitos, plantillas, datos de prueba, defectos e inteligencia', permission: 'catalog:read', group: 'calidad' },
  { id: 'traceability', label: 'Trazabilidad', hash: '#/traceability', icon: '⇄', description: 'Cadena de trazabilidad y evidencias', permission: 'trace:read', group: 'calidad' },
  { id: 'observability', label: 'Observabilidad', hash: '#/observability', icon: '◎', description: 'Eventos, salud y actividad', permission: 'event:read', group: 'calidad' },
  { id: 'budgets', label: 'Presupuestos', hash: '#/budgets', icon: '◱', description: 'Presupuestos, consumo y replanificaciones', permission: 'budget:read', group: 'calidad' },
  { id: 'projects', label: 'Proyectos', hash: '#/projects', icon: '▦', description: 'Proyectos autorizados, salud y configuracion', permission: 'project:read', group: 'administracion' },
  { id: 'admin', label: 'Administracion', hash: '#/admin', icon: '⚿', description: 'Usuarios, roles, API keys, sesiones y politicas', permission: 'users:read', group: 'administracion' },
  { id: 'security', label: 'Seguridad', hash: '#/security', icon: '◈', description: 'Politicas efectivas, matriz de agentes y eventos', permission: 'security:read', group: 'administracion' },
  { id: 'audit', label: 'Auditoria', hash: '#/audit', icon: '☰', description: 'Registro de acciones de la API', permission: 'audit:read', group: 'administracion' },
  { id: 'audit-center', label: 'Centro de auditoria', hash: '#/audit-center', icon: '▣', description: 'Paquetes, integridad, controles y retencion', permission: 'audit:read', group: 'administracion' },
  { id: 'configuration', label: 'Configuración', hash: '#/configuration', icon: '⚒', description: 'Configuración segura y estado operativo', permission: 'config:read', group: 'administracion' },
  { id: 'organizations', label: 'Organizaciones', hash: '#/organizations', icon: '◎', description: 'Multi-tenancy M-47: organizaciones, equipos, miembros e invitaciones', permission: 'users:read', group: 'administracion' },
  { id: 'onboarding', label: 'Onboarding', hash: '#/onboarding', icon: '▸', description: 'Configuración inicial progresiva (M-50)', permission: 'users:read', group: 'administracion' },
];

/** M-56: navegacion principal del modo simple, en el orden aprobado. */
export interface SimpleNavItem {
  routeId: RouteId;
  label: string;
  icon: string;
  description: string;
}

export const SIMPLE_NAV: SimpleNavItem[] = [
  { routeId: 'overview', label: 'Inicio', icon: '⌂', description: 'Tu punto de partida' },
  { routeId: 'assistant', label: 'Asistente IA', icon: '✦', description: 'Pedí un trabajo en lenguaje natural' },
  { routeId: 'new-job', label: 'Nuevo trabajo', icon: '＋', description: 'Guía paso a paso para empezar' },
  { routeId: 'my-jobs', label: 'Mis trabajos', icon: '▤', description: 'Seguí y consultá tus trabajos' },
  { routeId: 'results', label: 'Resultados', icon: '✓', description: 'Qué pasó y qué hacer ahora' },
  { routeId: 'evidences', label: 'Evidencias', icon: '▣', description: 'Archivos y pruebas de tus trabajos' },
  { routeId: 'agents', label: 'Agentes', icon: '⚉', description: 'Conocé quién puede ayudarte' },
  { routeId: 'configuration', label: 'Configuración', icon: '⚙', description: 'Preferencias y configuración' },
];

export function simpleNavRouteId(id: RouteId): boolean {
  return SIMPLE_NAV.some((item) => item.routeId === id);
}

export function routeById(id: string): RouteDefinition | undefined {
  return ROUTES.find((route) => route.id === id);
}

export function routeFromHash(hash: string): RouteDefinition {
  const id = hash.replace(/^#\/?/, '').split('/')[0] || 'overview';
  return routeById(id) ?? ROUTES[0];
}
