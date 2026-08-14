import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { redact, validateAgent } from './security.mjs';

const now = () => new Date().toISOString();

export const templates = [
  {
    id: 'template-researcher', name: 'Researcher', description: 'Inspects a workspace and produces evidence-backed findings.',
    runtime: 'codex', model: 'gpt-5.4-mini', systemPrompt: 'You are a careful research agent. Read before acting and do not modify files.',
    permissions: { sandbox: 'read-only', network: false, allowedTools: ['read'] },
    workingDirectoryPolicy: 'workspace', customWorkingDirectory: '', parameters: { timeoutMinutes: 20 },
  },
  {
    id: 'template-builder', name: 'Builder', description: 'Implements and verifies scoped changes in the selected workspace.',
    runtime: 'codex', model: 'gpt-5.4', systemPrompt: 'You are an implementation agent. Make scoped changes, test them, and summarize the result.',
    permissions: { sandbox: 'workspace-write', network: false, allowedTools: ['read', 'write', 'shell'] },
    workingDirectoryPolicy: 'workspace', customWorkingDirectory: '', parameters: { timeoutMinutes: 45 },
  },
];

export class AgentStore {
  constructor(filePath) { this.filePath = filePath; this.data = null; }

  async init() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try { this.data = JSON.parse(await fs.readFile(this.filePath, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const createdAt = now();
      this.data = {
        schemaVersion: 1,
        agents: templates.map((template) => ({ ...structuredClone(template), id: randomUUID(), enabled: true, version: 1, createdAt, updatedAt: createdAt })),
        versions: [], runs: [],
      };
      await this.persist();
    }
    return this.snapshot();
  }

  snapshot() { return redact(structuredClone(this.data)); }
  async persist() {
    const temp = `${this.filePath}.next`;
    await fs.writeFile(temp, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(temp, this.filePath);
  }

  async create(input) {
    const errors = validateAgent(input); if (errors.length) throw new Error(errors.join(' '));
    const createdAt = now();
    const agent = { ...structuredClone(input), id: randomUUID(), enabled: true, version: 1, createdAt, updatedAt: createdAt };
    this.data.agents.push(agent); await this.persist(); return redact(agent);
  }

  async update(id, input) {
    const index = this.data.agents.findIndex((agent) => agent.id === id); if (index < 0) throw new Error('Agent not found.');
    const previous = this.data.agents[index];
    const next = { ...structuredClone(input), id, enabled: previous.enabled, createdAt: previous.createdAt, updatedAt: now(), version: previous.version + 1 };
    const errors = validateAgent(next); if (errors.length) throw new Error(errors.join(' '));
    this.data.versions.unshift({ id: randomUUID(), agentId: id, version: previous.version, snapshot: redact(previous), createdAt: now() });
    this.data.agents[index] = next; await this.persist(); return redact(next);
  }

  async clone(id) {
    const source = this.data.agents.find((agent) => agent.id === id); if (!source) throw new Error('Agent not found.');
    return this.create({ ...structuredClone(source), name: `${source.name} Copy` });
  }

  async setEnabled(id, enabled) {
    const agent = this.data.agents.find((item) => item.id === id); if (!agent) throw new Error('Agent not found.');
    agent.enabled = Boolean(enabled); agent.updatedAt = now(); await this.persist(); return redact(agent);
  }

  async createRun(agent, task, workdir, launchContext = { source: 'direct', reference: '' }) {
    const run = { id: randomUUID(), agentId: agent.id, agentName: agent.name, agentVersion: agent.version, task, launchContext, workdir, runtime: agent.runtime, model: agent.model, permissions: redact(agent.permissions), status: 'running', startedAt: now(), finishedAt: null, output: '', error: null, diagnostic: null };
    this.data.runs.unshift(run); await this.persist(); return structuredClone(run);
  }

  async finishRun(id, patch) {
    const run = this.data.runs.find((item) => item.id === id); if (!run) throw new Error('Run not found.');
    Object.assign(run, redact(patch), { finishedAt: now() }); await this.persist(); return redact(run);
  }
}
