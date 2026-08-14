import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentStore, templates } from './store.mjs';
import { CodexRuntime, RuntimeRegistry, diagnoseRun, parseCodexOutput } from './runtime.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(here, '../..');
const registry = new RuntimeRegistry().register(new CodexRuntime());
const activeProcesses = new Map();
let store;

function registerIpc() {
  ipcMain.handle('state:get', () => ({ ...store.snapshot(), templates, runtimes: registry.list(), workspaceRoot }));
  ipcMain.handle('agent:create', (_, input) => store.create(input));
  ipcMain.handle('agent:update', (_, id, input) => store.update(id, input));
  ipcMain.handle('agent:clone', (_, id) => store.clone(id));
  ipcMain.handle('agent:enabled', (_, id, enabled) => store.setEnabled(id, enabled));
  ipcMain.handle('directory:choose', async () => (await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })).filePaths[0] || null);
  ipcMain.handle('run:cancel', (_, id) => activeProcesses.get(id)?.kill('SIGTERM') || false);
  ipcMain.handle('run:start', async (_, agentId, task, launchContext) => {
    const agent = store.data.agents.find((item) => item.id === agentId);
    if (!agent) throw new Error('Agent not found.');
    if (!agent.enabled) throw new Error('This agent is disabled.');
    if (!task?.trim()) throw new Error('Describe the task before running it.');
    if (!['direct', 'task', 'calendar'].includes(launchContext?.source)) throw new Error('Launch source is invalid.');
    launchContext = { source: launchContext.source, reference: String(launchContext.reference || '').slice(0, 200) };
    const adapter = registry.get(agent.runtime);
    const provisionalWorkdir = agent.workingDirectoryPolicy === 'custom' ? agent.customWorkingDirectory : workspaceRoot;
    const run = await store.createRun(agent, task.trim(), provisionalWorkdir, launchContext);
    try {
      const result = await adapter.run({ agent, task, workspaceRoot, onProcess: (child) => activeProcesses.set(run.id, child) });
      activeProcesses.delete(run.id);
      const output = parseCodexOutput(result.stdout);
      return store.finishRun(run.id, result.code === 0
        ? { status: 'succeeded', output, workdir: result.workdir }
        : { status: 'failed', output, error: result.stderr, diagnostic: diagnoseRun(result), workdir: result.workdir });
    } catch (error) {
      activeProcesses.delete(run.id);
      return store.finishRun(run.id, { status: 'failed', error: error.message, diagnostic: diagnoseRun({ code: -1, stderr: error.message }) });
    }
  });
}

app.whenReady().then(async () => {
  store = new AgentStore(path.join(app.getPath('userData'), 'metafab-data.json'));
  await store.init(); registerIpc();
  const window = new BrowserWindow({ width: 1320, height: 840, minWidth: 980, minHeight: 680, titleBarStyle: 'hiddenInset', backgroundColor: '#f5f3ee', webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  await window.loadFile(path.join(here, '../renderer/index.html'));
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
