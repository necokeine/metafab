import test from 'node:test';
import assert from 'node:assert/strict';
import { RuntimeRegistry, diagnoseRun, parseCodexOutput } from '../src/main/runtime.mjs';

test('runtime registry supports future adapters', () => {
  const registry = new RuntimeRegistry().register({ id: 'custom', label: 'Custom Runtime' });
  assert.equal(registry.get('custom').label, 'Custom Runtime');
  assert.throws(() => registry.get('missing'), /not installed/);
});

test('Codex JSONL output extracts the latest agent message', () => {
  const output = [
    JSON.stringify({ type: 'thread.started', thread_id: '123' }),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Finished successfully.' } }),
  ].join('\n');
  assert.equal(parseCodexOutput(output), 'Finished successfully.');
});

test('run diagnostics identify common failures', () => {
  assert.match(diagnoseRun({ code: 1, stderr: 'Unauthorized' }), /authentication/);
  assert.match(diagnoseRun({ code: 1, stderr: 'EACCES' }), /denied/);
  assert.match(diagnoseRun({ code: null, signal: 'SIGTERM', stderr: '' }), /timeout|cancelled/);
});
