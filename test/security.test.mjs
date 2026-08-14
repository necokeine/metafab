import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRunPrompt, redact, resolveWorkingDirectory, validateAgent } from '../src/main/security.mjs';

const validAgent = {
  name: 'Builder', runtime: 'codex', model: 'gpt-5.4', systemPrompt: 'Build carefully.',
  workingDirectoryPolicy: 'workspace', customWorkingDirectory: '',
  permissions: { sandbox: 'workspace-write', allowedTools: ['read', 'write'] }, parameters: { timeoutMinutes: 30 },
};

test('redact removes nested and inline credentials', () => {
  assert.deepEqual(redact({ API_KEY: 'secret', nested: { note: 'bearer abcdefghijklmnop' } }), { API_KEY: '[REDACTED]', nested: { note: '[REDACTED]' } });
});

test('agent validation enforces explicit permission and timeout boundaries', () => {
  assert.deepEqual(validateAgent(validAgent), []);
  assert.match(validateAgent({ ...validAgent, permissions: { sandbox: 'danger-full-access' } }).join(' '), /Sandbox/);
  assert.match(validateAgent({ ...validAgent, permissions: { sandbox: 'read-only', allowedTools: ['write'] } }).join(' '), /write tool/);
  assert.match(validateAgent({ ...validAgent, parameters: { timeoutMinutes: 0 } }).join(' '), /Timeout/);
});

test('working directory policies resolve predictably', () => {
  assert.equal(resolveWorkingDirectory('workspace', '/repo', ''), '/repo');
  assert.equal(resolveWorkingDirectory('temporary', '/repo', ''), null);
  assert.throws(() => resolveWorkingDirectory('custom', '/repo', ''), /required/);
});

test('system prompt and task remain visibly separated', () => {
  assert.equal(buildRunPrompt(validAgent, 'Fix tests'), 'Build carefully.\n\nPermission boundary: workspace-write. Allowed tool categories: read, write.\n\nTask:\nFix tests');
});
