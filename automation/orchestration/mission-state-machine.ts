/**
 * M-26 — Máquina de estados verificable para misiones y tareas.
 *
 * Todas las transiciones se validan contra un grafo explícito y conservan
 * historial con motivo/actor/timestamp. No se permiten saltos silenciosos.
 */
import {
  type Mission,
  type MissionStatus,
  type MissionStateTransition,
  type TaskStatus,
  isTerminalMissionStatus,
} from './mission-contracts.js';

export const MISSION_TRANSITIONS: Record<MissionStatus, MissionStatus[]> = {
  PENDING: ['PLANNING', 'CANCELLED', 'BLOCKED'],
  PLANNING: ['READY', 'BLOCKED', 'FAILED', 'CANCELLED', 'REQUIRES_APPROVAL'],
  READY: ['RUNNING', 'BLOCKED', 'CANCELLED', 'REQUIRES_APPROVAL'],
  RUNNING: ['REVIEWING', 'BLOCKED', 'FAILED', 'CANCELLED', 'REQUIRES_APPROVAL'],
  REVIEWING: ['COMPLETED', 'FAILED', 'BLOCKED', 'REQUIRES_APPROVAL', 'CANCELLED'],
  REQUIRES_APPROVAL: ['READY', 'RUNNING', 'REVIEWING', 'BLOCKED', 'CANCELLED', 'FAILED'],
  COMPLETED: [],
  BLOCKED: ['READY', 'RUNNING', 'FAILED', 'CANCELLED'],
  FAILED: ['READY', 'BLOCKED', 'CANCELLED'],
  CANCELLED: [],
};

export const TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  PENDING: ['READY', 'BLOCKED', 'SKIPPED', 'CANCELLED'],
  READY: ['RUNNING', 'BLOCKED', 'SKIPPED', 'CANCELLED', 'REQUIRES_APPROVAL'],
  // RUNNING -> READY permite recuperar tareas interrumpidas sin duplicar resultados.
  RUNNING: ['READY', 'COMPLETED', 'FAILED', 'BLOCKED', 'CANCELLED', 'REQUIRES_APPROVAL'],
  REQUIRES_APPROVAL: ['READY', 'RUNNING', 'BLOCKED', 'FAILED', 'CANCELLED'],
  BLOCKED: ['READY', 'FAILED', 'CANCELLED', 'SKIPPED'],
  FAILED: ['READY', 'BLOCKED', 'SKIPPED', 'CANCELLED'],
  SKIPPED: [],
  COMPLETED: [],
  CANCELLED: [],
};

export interface TransitionResult<T> {
  valid: boolean;
  reason: string;
  value: T;
}

export function canTransitionMission(from: MissionStatus, to: MissionStatus): boolean {
  return MISSION_TRANSITIONS[from].includes(to);
}

export function canTransitionTask(from: TaskStatus, to: TaskStatus): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

export function transitionMission(
  mission: Mission,
  to: MissionStatus,
  reason: string,
  actor = 'autonomous-orchestrator'
): TransitionResult<MissionStatus> {
  const from = mission.status;
  if (!canTransitionMission(from, to)) {
    return {
      valid: false,
      reason: `Transición de misión no permitida: ${from} -> ${to}`,
      value: from,
    };
  }
  const transition: MissionStateTransition = {
    from,
    to,
    reason,
    at: new Date().toISOString(),
    actor,
  };
  mission.status = to;
  mission.state_history.push(transition);
  mission.updated_at = transition.at;
  if (to === 'RUNNING' && !mission.started_at) mission.started_at = transition.at;
  if (isTerminalMissionStatus(to)) mission.finished_at = transition.at;
  return { valid: true, reason: `Transición registrada: ${from} -> ${to}`, value: to };
}

export function transitionTask(
  task: { status: TaskStatus; updated_at: string },
  to: TaskStatus,
  reason: string
): TransitionResult<TaskStatus> {
  const from = task.status;
  if (!canTransitionTask(from, to)) {
    return {
      valid: false,
      reason: `Transición de tarea ${from} -> ${to} no permitida`,
      value: from,
    };
  }
  task.status = to;
  task.updated_at = new Date().toISOString();
  return { valid: true, reason: `${from} -> ${to}: ${reason}`, value: to };
}

export function validateMissionHistory(mission: Mission): { valid: boolean; gaps: string[] } {
  const gaps: string[] = [];
  if (mission.state_history.length === 0) gaps.push('sin transiciones registradas');
  for (let i = 1; i < mission.state_history.length; i += 1) {
    const prev = mission.state_history[i - 1];
    const current = mission.state_history[i];
    if (prev.to !== current.from) {
      gaps.push(`historial no contiguo en ${i}: ${prev.to} != ${current.from}`);
    }
  }
  const last = mission.state_history[mission.state_history.length - 1];
  if (last && last.to !== mission.status) {
    gaps.push(`estado actual ${mission.status} no coincide con historial ${last.to}`);
  }
  return { valid: gaps.length === 0, gaps };
}
