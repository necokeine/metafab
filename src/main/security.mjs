import path from 'node:path';

const SECRET_KEYS = /(?:api[_-]?key|token|secret|password|authorization|cookie)/i;
const SECRET_VALUES = /(?:sk-[A-Za-z0-9_-]{12,}|bearer\s+[A-Za-z0-9._-]{12,})/gi;

export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEYS.test(key) ? '[REDACTED]' : redact(item),
    ]));
  }
  return typeof value === 'string' ? value.replace(SECRET_VALUES, '[REDACTED]') : value;
}

export function resolveWorkingDirectory(policy, workspaceRoot, customDirectory) {
  const root = path.resolve(workspaceRoot);
  if (policy === 'workspace') return root;
  if (policy === 'temporary') return null;
  if (policy !== 'custom') throw new Error(`Unknown working directory policy: ${policy}`);
  if (!customDirectory) throw new Error('A custom working directory is required.');
  return path.resolve(customDirectory);
}

export function validateAgent(agent) {
  const errors = [];
  if (!agent.name?.trim()) errors.push('Name is required.');
  if (!agent.runtime) errors.push('Runtime is required.');
  if (!agent.model?.trim()) errors.push('Model is required.');
  if (!agent.systemPrompt?.trim()) errors.push('System prompt is required.');
  if (!['workspace', 'custom', 'temporary'].includes(agent.workingDirectoryPolicy)) {
    errors.push('Working directory policy is invalid.');
  }
  if (agent.workingDirectoryPolicy === 'custom' && !agent.customWorkingDirectory?.trim()) {
    errors.push('Custom working directory is required.');
  }
  if (!['read-only', 'workspace-write'].includes(agent.permissions?.sandbox)) {
    errors.push('Sandbox must be read-only or workspace-write.');
  }
  const tools = agent.permissions?.allowedTools || [];
  if (!Array.isArray(tools) || tools.some((tool) => !['read', 'write', 'shell'].includes(tool))) {
    errors.push('Allowed tools contain an unsupported category.');
  }
  if (agent.permissions?.sandbox === 'read-only' && tools.includes('write')) {
    errors.push('The write tool requires the workspace-write sandbox.');
  }
  if ((agent.parameters?.timeoutMinutes ?? 0) < 1 || (agent.parameters?.timeoutMinutes ?? 0) > 240) {
    errors.push('Timeout must be between 1 and 240 minutes.');
  }
  return errors;
}

export function buildRunPrompt(agent, task) {
  const tools = agent.permissions.allowedTools?.join(', ') || 'none';
  return `${agent.systemPrompt.trim()}\n\nPermission boundary: ${agent.permissions.sandbox}. Allowed tool categories: ${tools}.\n\nTask:\n${task.trim()}`;
}
