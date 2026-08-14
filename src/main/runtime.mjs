import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildRunPrompt, resolveWorkingDirectory } from './security.mjs';

export class RuntimeRegistry {
  constructor() { this.adapters = new Map(); }
  register(adapter) { this.adapters.set(adapter.id, adapter); return this; }
  get(id) { const adapter = this.adapters.get(id); if (!adapter) throw new Error(`Runtime “${id}” is not installed.`); return adapter; }
  list() { return [...this.adapters.values()].map(({ id, label }) => ({ id, label })); }
}

export class CodexRuntime {
  id = 'codex'; label = 'OpenAI Codex';
  async run({ agent, task, workspaceRoot, onProcess }) {
    let temporaryDirectory;
    let workdir = resolveWorkingDirectory(agent.workingDirectoryPolicy, workspaceRoot, agent.customWorkingDirectory);
    if (!workdir) { temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'metafab-run-')); workdir = temporaryDirectory; }
    await fs.access(workdir);
    const args = ['exec', '--json', '--color', 'never', '--skip-git-repo-check', '-m', agent.model, '-s', agent.permissions.sandbox, '-C', workdir, '-'];
    const env = { ...process.env };
    if (!agent.permissions.network) env.CODEX_NETWORK_DISABLED = '1';
    const result = await new Promise((resolve) => {
      const child = spawn('codex', args, { cwd: workdir, env, stdio: ['pipe', 'pipe', 'pipe'] });
      onProcess?.(child);
      let stdout = ''; let stderr = '';
      const timer = setTimeout(() => child.kill('SIGTERM'), agent.parameters.timeoutMinutes * 60_000);
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.on('error', (error) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: `${stderr}\n${error.message}` }); });
      child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr }); });
      child.stdin.end(buildRunPrompt(agent, task));
    });
    if (temporaryDirectory) await fs.rm(temporaryDirectory, { recursive: true, force: true });
    return { ...result, workdir };
  }
}

export function parseCodexOutput(jsonl) {
  const messages = [];
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      const text = event.item?.content?.map?.((part) => part.text).filter(Boolean).join('\n') || event.item?.text || event.message;
      if (text) messages.push(text);
    } catch { /* retain well-formed events only */ }
  }
  return messages.at(-1) || jsonl.trim();
}

export function diagnoseRun(result) {
  const detail = (result.stderr || '').trim();
  if (result.signal === 'SIGTERM') return 'Run exceeded its configured timeout or was cancelled.';
  if (/ENOENT|not found/i.test(detail)) return 'Codex CLI was not found. Install it and ensure it is on PATH.';
  if (/auth|unauthorized|login/i.test(detail)) return 'Codex authentication failed. Sign in with the Codex CLI and retry.';
  if (/permission|EACCES/i.test(detail)) return 'The configured sandbox or working directory denied access.';
  return detail || `Codex exited with code ${result.code}.`;
}
