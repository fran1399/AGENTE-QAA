// M-25 — Onboarding y Administración de Integraciones (modelos).
//
// Este módulo SOLO describe y valida el estado de las integraciones. No crea
// instancias de los adaptadores (M-11 a M-17), no ejecuta llamadas de red y
// nunca almacena ni devuelve credenciales: únicamente nombres de variables de
// entorno.
//
// Separación de responsabilidades:
//   - Adaptadores: conexión técnica con la plataforma externa.
//   - Este módulo: descubrimiento, configuración, estado y guía de onboarding.
//   - QA Core: gobierno, evidencia y clasificación de fallos.

/** Estados posibles de una integración, en orden de confianza creciente. */
export type IntegrationState =
  | 'NOT_CONFIGURED'
  | 'CONFIGURED'
  | 'AUTHENTICATED'
  | 'CONNECTED'
  | 'OPERATIONAL'
  | 'VERIFIED';

/** Capacidad declarada de una integración. */
export interface IntegrationCapability {
  id: string;
  description: string;
  read_only: boolean;
  human_approval_required: boolean;
}

/** Descripción estática de un adaptador disponible (sin valores secretos). */
export interface IntegrationDescriptor {
  adapter_id: string;
  name: string;
  platform: string;
  required_config: string[];
  credential_env_vars: string[];
  capabilities: IntegrationCapability[];
  dependencies: string[];
}

/**
 * Estado dinámico de una integración para un proyecto concreto (M-10).
 * Contiene nombres de campos/variables ausentes, nunca sus valores.
 */
export interface IntegrationStatus {
  adapter_id: string;
  project_id: string;
  state: IntegrationState;
  missing_config: string[];
  missing_credentials: string[];
  diagnostics: string[];
  available_capabilities: IntegrationCapability[];
  last_checked: string;
}
