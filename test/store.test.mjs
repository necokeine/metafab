import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AgentStore } from '../src/main/store.mjs';

test('store seeds distinct agents and preserves versioned changes and runs', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'metafab-store-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new AgentStore(path.join(directory, 'data.json'));
  await store.init();
  assert.equal(store.data.agents.length, 2);
  assert.notEqual(store.data.agents[0].permissions.sandbox, store.data.agents[1].permissions.sandbox);

  const agent = store.data.agents[0];
  const updated = await store.update(agent.id, { ...agent, description: 'Updated purpose' });
  assert.equal(updated.version, 2);
  assert.equal(store.data.versions[0].version, 1);

  const run = await store.createRun(updated, 'Inspect project', '/repo');
  const finished = await store.finishRun(run.id, { status: 'succeeded', output: 'Done' });
  assert.equal(finished.status, 'succeeded');
  assert.equal(finished.agentVersion, 2);
  assert.ok(finished.finishedAt);
});

test('store redacts sensitive run output before persistence', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'metafab-redact-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new AgentStore(path.join(directory, 'data.json'));
  await store.init();
  const run = await store.createRun(store.data.agents[0], 'test', '/repo');
  await store.finishRun(run.id, { status: 'failed', error: 'Authorization: bearer abcdefghijklmnop' });
  assert.doesNotMatch(await fs.readFile(store.filePath, 'utf8'), /abcdefghijklmnop/);
});
