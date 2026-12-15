#!/usr/bin/env node
/**
 * M-38.5 - Auditoria reproducible del repositorio.
 * Solo lectura: no borra, mueve ni restaura archivos.
 * Uso: node automation/scripts/audit-repository.mjs [--json]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';

const ROOT = resolve(new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.artifacts', '.dist', '.runs', '.pipeline', '.projects', '.baselines', '.security', '.observability', '.api', 'test-results', 'playwright-report', 'blob-report']);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function frontMatter(text) {
  return text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
}

const files = walk(ROOT);
const agentsDir = join(ROOT, '.opencode', 'agents');
const skillsDir = join(ROOT, '.opencode', 'skills');
const agentFiles = existsSync(agentsDir) ? readdirSync(agentsDir).filter((f) => f.endsWith('.md')) : [];
const skillDirs = existsSync(skillsDir) ? readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];

const agents = agentFiles.map((file) => {
  const path = join(agentsDir, file);
  const fm = frontMatter(readFileSync(path, 'utf8'));
  return {
    agent_id: basename(file, '.md'),
    path: relative(ROOT, path),
    description: /description:\s*\S/.test(fm),
    mode: fm.match(/^mode:\s*(\S+)/m)?.[1] ?? null,
    model: fm.match(/^model:\s*(\S+)/m)?.[1] ?? null,
    permission_rules: (fm.match(/action:/g) ?? []).length,
    edit_denied: /action:\s*edit[\s\S]*?effect:\s*deny/.test(fm),
    external_directory_denied: /action:\s*external_directory[\s\S]*?effect:\s*deny/.test(fm),
  };
});

const skills = skillDirs.map((id) => {
  const path = join(skillsDir, id, 'SKILL.md');
  const exists = existsSync(path);
  const text = exists ? readFileSync(path, 'utf8') : '';
  const fm = frontMatter(text);
  return {
    skill_id: id,
    path: relative(ROOT, path),
    exists,
    name: fm.match(/^name:\s*(\S+)/m)?.[1] ?? null,
    description: /description:\s*\S/.test(fm),
    compatibility: fm.match(/^compatibility:\s*(\S+)/m)?.[1] ?? null,
    chars: text.length,
    sections: (text.match(/^##\s+/gm) ?? []).length,
  };
});

// Definiciones alternativas activas fuera de la ubicacion canonica.
const alternate = files.filter((file) => {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (rel.startsWith('.opencode/agents/') || rel.startsWith('.opencode/skills/')) return false;
  if (rel.startsWith('automation/tests/') || rel.startsWith('docs/')) return false;
  return /(^|\/)(agents?)\/[^/]+\.md$/.test(rel) || /(^|\/)skills\/[^/]+\/SKILL\.md$/.test(rel);
});

let git = { available: false, entries: 0, groups: {} };
try {
  const raw = execFileSync('git', ['status', '--porcelain=v1'], { cwd: ROOT, encoding: 'utf8' });
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const groups = { modified: 0, untracked: 0, deleted: 0, renamed: 0, other: 0 };
  for (const line of lines) {
    if (line.startsWith(' M') || line.startsWith('M ')) groups.modified += 1;
    else if (line.startsWith('??')) groups.untracked += 1;
    else if (line.startsWith(' D') || line.startsWith('D ')) groups.deleted += 1;
    else if (line.startsWith('R')) groups.renamed += 1;
    else groups.other += 1;
  }
  git = { available: true, entries: lines.length, groups };
} catch { /* no git */ }

const opencodePath = join(ROOT, 'opencode.json');
const opencode = existsSync(opencodePath) ? JSON.parse(readFileSync(opencodePath, 'utf8')) : {};
const mcpServers = Object.entries(opencode.mcp?.servers ?? {}).map(([id, cfg]) => ({
  server_id: id,
  type: cfg.type ?? (cfg.url ? 'remote' : 'local'),
  url: cfg.url ?? null,
  disabled: cfg.disabled === true,
  verified: false,
  note: 'Declarado en opencode.json; sin prueba de conexion en esta auditoria.',
}));

const rootDocs = readdirSync(ROOT, { withFileTypes: true })
  .filter((e) => e.isFile() && extname(e.name).toLowerCase() === '.md')
  .map((e) => e.name);
const rootReports = rootDocs.filter((name) => /FINAL|REPORT|SUMMARY|VALIDATION|CONSOLIDATION|PLAN/i.test(name));

const canonicalDuplicates = {
  agent_ids: agents.map((a) => a.agent_id).filter((id, i, all) => all.indexOf(id) !== i),
  skill_ids: skills.map((s) => s.skill_id).filter((id, i, all) => all.indexOf(id) !== i),
};

const result = {
  generated_at: new Date().toISOString(),
  root: ROOT,
  counts: {
    agents: agents.length,
    skills: skills.length,
    root_markdown_docs: rootDocs.length,
    root_reports: rootReports.length,
    alternate_agent_skill_definitions: alternate.length,
  },
  agents,
  skills,
  mcp: mcpServers,
  git,
  duplicates: canonicalDuplicates,
  alternate_definitions: alternate.map((f) => relative(ROOT, f)),
  root_reports: rootReports,
  findings: [
    ...(agents.some((a) => !a.edit_denied) ? ['Agente sin edit deny'] : []),
    ...(agents.some((a) => !a.external_directory_denied) ? ['Agente sin external_directory deny'] : []),
    ...(skills.filter((s) => !s.exists || !s.description || s.compatibility !== 'opencode').map((s) => `Skill incompleta: ${s.skill_id}`)),
    ...(alternate.length ? [`${alternate.length} definicion(es) alternativa(s) fuera de .opencode`] : []),
    ...(mcpServers.filter((m) => !m.disabled && !m.verified).length ? ['MCP declarado sin verificacion'] : []),
    ...(rootReports.length > 10 ? [`${rootReports.length} reportes Markdown en raiz: consolidar indice`] : []),
  ],
};

if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
else {
  console.log(`AGENTE-QAA repository audit - ${result.generated_at}`);
  console.log(`Agentes: ${agents.length} | Skills: ${skills.length} | Definiciones alternativas: ${alternate.length}`);
  console.log(`Git: ${git.available ? `${git.entries} entradas ${JSON.stringify(git.groups)}` : 'no disponible'}`);
  console.log(`MCP declarados: ${mcpServers.map((m) => `${m.server_id}(${m.disabled ? 'disabled' : 'unverified'})`).join(', ') || 'ninguno'}`);
  console.log(`Root Markdown: ${rootDocs.length} | reportes: ${rootReports.length}`);
  console.log('Hallazgos:');
  for (const finding of result.findings) console.log(` - ${finding}`);
}
