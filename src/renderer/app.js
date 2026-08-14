const api = window.metafab;
const state = { data: null, selectedId: null, tab: 'configure', draft: null, running: false };
const $ = (selector) => document.querySelector(selector);
const escapeHtml = (value = '') => String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));

function toast(message) { const node = $('#toast'); node.textContent = message; node.classList.add('show'); setTimeout(() => node.classList.remove('show'), 3000); }
async function refresh(selectId = state.selectedId) { state.data = await api.getState(); state.selectedId = selectId || state.data.agents[0]?.id; render(); }
function current() { return state.data.agents.find((agent) => agent.id === state.selectedId); }

function render() {
  $('#workspace').textContent = state.data.workspaceRoot;
  $('#agent-count').textContent = state.data.agents.length;
  $('#agent-list').innerHTML = state.data.agents.map((agent) => `<button class="agent-row ${agent.id === state.selectedId ? 'selected' : ''}" data-agent="${agent.id}"><span class="avatar">${escapeHtml(agent.name[0]?.toUpperCase())}</span><span><b>${escapeHtml(agent.name)}</b><small>${escapeHtml(agent.description)}</small></span><span class="status ${agent.enabled ? '' : 'off'}"></span></button>`).join('');
  $('#template-list').innerHTML = state.data.templates.map((template) => `<button class="template-row" data-template="${template.id}"><span class="avatar">＋</span><span><b>${escapeHtml(template.name)}</b><small>${escapeHtml(template.description)}</small></span></button>`).join('');
  renderDetail();
}

function renderDetail() {
  const agent = current();
  if (!agent) { $('#detail').innerHTML = '<div class="empty"><h2>No agents yet</h2><p>Create one or start from a template.</p></div>'; return; }
  $('#detail').innerHTML = `<div class="detail-head"><div><h2>${escapeHtml(agent.name)}</h2><p>${escapeHtml(agent.description || 'No description')}</p></div><div class="actions"><button class="ghost" id="clone">Duplicate</button><button class="${agent.enabled ? 'danger' : 'secondary'}" id="toggle">${agent.enabled ? 'Disable' : 'Enable'}</button></div></div><div class="tabs"><button class="tab ${state.tab === 'configure' ? 'active' : ''}" data-tab="configure">Configuration</button><button class="tab ${state.tab === 'run' ? 'active' : ''}" data-tab="run">Run & history</button><button class="tab ${state.tab === 'versions' ? 'active' : ''}" data-tab="versions">Versions</button></div><div id="tab-content"></div>`;
  if (state.tab === 'configure') renderForm(agent);
  if (state.tab === 'run') renderRuns(agent);
  if (state.tab === 'versions') renderVersions(agent);
}

function renderForm(agent) {
  $('#tab-content').innerHTML = `<form id="agent-form" class="form">
    <div class="field"><label>Name</label><input name="name" value="${escapeHtml(agent.name)}" required></div>
    <div class="field"><label>Runtime</label><select name="runtime">${state.data.runtimes.map((r) => `<option value="${r.id}" ${r.id === agent.runtime ? 'selected' : ''}>${escapeHtml(r.label)}</option>`).join('')}</select></div>
    <div class="field full"><label>Description</label><input name="description" value="${escapeHtml(agent.description)}"></div>
    <div class="field"><label>Model</label><input name="model" value="${escapeHtml(agent.model)}" required><span class="hint">Passed directly to the selected runtime.</span></div>
    <div class="field"><label>Timeout (minutes)</label><input name="timeoutMinutes" type="number" min="1" max="240" value="${agent.parameters.timeoutMinutes}"></div>
    <div class="field full"><label>System prompt</label><textarea name="systemPrompt" required>${escapeHtml(agent.systemPrompt)}</textarea></div>
    <div class="field"><label>Working directory</label><select name="workingDirectoryPolicy"><option value="workspace" ${agent.workingDirectoryPolicy === 'workspace' ? 'selected' : ''}>Current workspace</option><option value="custom" ${agent.workingDirectoryPolicy === 'custom' ? 'selected' : ''}>Custom directory</option><option value="temporary" ${agent.workingDirectoryPolicy === 'temporary' ? 'selected' : ''}>Temporary directory</option></select></div>
    <div class="field"><label>Custom directory</label><div style="display:flex;gap:6px"><input name="customWorkingDirectory" value="${escapeHtml(agent.customWorkingDirectory)}" placeholder="/path/to/project"><button type="button" class="ghost" id="browse">Browse</button></div></div>
    <div class="field full"><label>Permission boundary</label><div class="permission-card"><select name="sandbox"><option value="read-only" ${agent.permissions.sandbox === 'read-only' ? 'selected' : ''}>Read-only — inspect, never edit</option><option value="workspace-write" ${agent.permissions.sandbox === 'workspace-write' ? 'selected' : ''}>Workspace write — edit within workspace</option></select><p>Metafab never offers unrestricted host access. The selected boundary is captured with every run.</p></div></div>
    <div class="field full"><label>Allowed tool categories</label><input name="allowedTools" value="${escapeHtml((agent.permissions.allowedTools || []).join(', '))}" placeholder="read, write, shell"><span class="hint">Choose from read, write, shell. The sandbox remains the enforced filesystem boundary.</span></div>
    <div class="form-footer"><button class="primary" type="submit">Save new version</button></div>
  </form>`;
}

function renderRuns(agent) {
  const runs = state.data.runs.filter((run) => run.agentId === agent.id);
  $('#tab-content').innerHTML = `<div class="run-box"><b>Start a task</b><div class="form" style="margin-top:10px"><div class="field"><label>Launch source</label><select id="source"><option value="direct">Direct</option><option value="task">Task</option><option value="calendar">Calendar</option></select></div><div class="field"><label>Task / event reference</label><input id="reference" placeholder="Optional local ID"></div></div><textarea id="task" placeholder="Describe an outcome for ${escapeHtml(agent.name)}…"></textarea><div class="run-footer"><span class="boundary">${escapeHtml(agent.permissions.sandbox)} · ${escapeHtml(agent.workingDirectoryPolicy)} · v${agent.version}</span><button id="run" class="primary" ${state.running || !agent.enabled ? 'disabled' : ''}>${state.running ? 'Running…' : 'Run agent'}</button></div></div><div class="run-list">${runs.length ? runs.map((run) => `<article class="run-card"><div class="run-meta"><span><span class="badge ${run.status}">${run.status}</span> · ${escapeHtml(run.launchContext?.source || 'direct')} · v${run.agentVersion} · ${escapeHtml(new Date(run.startedAt).toLocaleString())}</span><span>${escapeHtml(run.model)}</span></div><p>${escapeHtml(run.task)}</p>${run.output ? `<div class="run-output">${escapeHtml(run.output)}</div>` : ''}${run.diagnostic ? `<div class="run-output">Diagnostic: ${escapeHtml(run.diagnostic)}</div>` : ''}</article>`).join('') : '<div class="empty"><p>No runs recorded for this agent.</p></div>'}</div>`;
}

function renderVersions(agent) {
  const versions = state.data.versions.filter((item) => item.agentId === agent.id);
  $('#tab-content').innerHTML = `<div class="run-list"><article class="run-card"><div class="run-meta"><span><span class="badge succeeded">current</span> · version ${agent.version}</span><span>${escapeHtml(new Date(agent.updatedAt).toLocaleString())}</span></div><p>${escapeHtml(agent.description)}</p></article>${versions.map((item) => `<article class="run-card"><div class="run-meta"><span>Version ${item.version}</span><span>${escapeHtml(new Date(item.createdAt).toLocaleString())}</span></div><p>${escapeHtml(item.snapshot.description)}</p><div class="run-output">Model: ${escapeHtml(item.snapshot.model)}\nSandbox: ${escapeHtml(item.snapshot.permissions.sandbox)}</div></article>`).join('')}</div>`;
}

document.addEventListener('click', async (event) => {
  const agentRow = event.target.closest('[data-agent]'); if (agentRow) { state.selectedId = agentRow.dataset.agent; state.tab = 'configure'; render(); return; }
  const templateRow = event.target.closest('[data-template]'); if (templateRow) { const template = state.data.templates.find((item) => item.id === templateRow.dataset.template); try { const created = await api.createAgent(template); await refresh(created.id); toast(`${created.name} created`); } catch (error) { toast(error.message); } return; }
  const tab = event.target.closest('[data-tab]'); if (tab) { state.tab = tab.dataset.tab; renderDetail(); return; }
  if (event.target.id === 'new-agent') { const base = { ...state.data.templates[0], name: 'Untitled agent', description: '', systemPrompt: 'You are a focused assistant. Complete the assigned task within the configured permission boundary.' }; try { const created = await api.createAgent(base); await refresh(created.id); toast('Agent created'); } catch (error) { toast(error.message); } }
  if (event.target.id === 'clone') { const created = await api.cloneAgent(state.selectedId); await refresh(created.id); toast('Agent duplicated'); }
  if (event.target.id === 'toggle') { const agent = current(); await api.setAgentEnabled(agent.id, !agent.enabled); await refresh(); toast(agent.enabled ? 'Agent disabled' : 'Agent enabled'); }
  if (event.target.id === 'browse') { const selected = await api.chooseDirectory(); if (selected) document.querySelector('[name="customWorkingDirectory"]').value = selected; }
  if (event.target.id === 'run') { const task = $('#task').value; const launchContext = { source: $('#source').value, reference: $('#reference').value }; state.running = true; renderDetail(); try { const run = await api.startRun(state.selectedId, task, launchContext); toast(run.status === 'succeeded' ? 'Run completed' : run.diagnostic); } catch (error) { toast(error.message); } finally { state.running = false; await refresh(); } }
});

document.addEventListener('submit', async (event) => {
  if (event.target.id !== 'agent-form') return; event.preventDefault();
  const values = Object.fromEntries(new FormData(event.target)); const agent = current();
  const allowedTools = values.allowedTools.split(',').map((tool) => tool.trim()).filter(Boolean);
  const input = { name: values.name, description: values.description, runtime: values.runtime, model: values.model, systemPrompt: values.systemPrompt, workingDirectoryPolicy: values.workingDirectoryPolicy, customWorkingDirectory: values.customWorkingDirectory, permissions: { ...agent.permissions, sandbox: values.sandbox, allowedTools }, parameters: { ...agent.parameters, timeoutMinutes: Number(values.timeoutMinutes) } };
  try { await api.updateAgent(agent.id, input); await refresh(); toast('Saved as a new version'); } catch (error) { toast(error.message); }
});

refresh().catch((error) => toast(error.message));
