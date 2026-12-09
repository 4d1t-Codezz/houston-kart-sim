// Desktop shell: a dedicated, GPU-accelerated window for the game (no browser tab throttling or iframe overhead).
const { app, BrowserWindow, Menu, dialog, net, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile, spawn } = require('child_process');

// Self-update: on launch, ask GitHub for the latest release; if it is newer, offer to download and swap it in.
const REPO = '4d1t-Codezz/houston-kart-sim';
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function download(url, file) { const r = await net.fetch(url); if (!r.ok) throw new Error('download failed: ' + r.status); fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); }
async function checkForUpdate(win) {
  if (!app.isPackaged) return;
  let rel; try { const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } }); if (!r.ok) return; rel = await r.json(); } catch (e) { return; }
  const latest = String(rel.tag_name || '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(latest) || !newer(latest, app.getVersion())) return;
  const { response } = await dialog.showMessageBox(win, { type: 'info', buttons: ['Update now', 'Later'], defaultId: 0, cancelId: 1,
    message: `Houston Kart Sim ${latest} is out`, detail: `You have ${app.getVersion()}. Update now? The game closes, installs the new version and opens again (about a minute).` });
  if (response !== 0) return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hks-update-'));
  try {
    if (process.platform === 'darwin') {
      const appPath = path.resolve(process.execPath, '../../..');
      fs.accessSync(path.dirname(appPath), fs.constants.W_OK);
      const zip = path.join(tmp, 'hks.zip'), out = path.join(tmp, 'new');
      await download(`https://github.com/${REPO}/releases/download/v${latest}/Houston-Kart-Sim-mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}.zip`, zip);
      await new Promise((res, rej) => execFile('/usr/bin/ditto', ['-x', '-k', zip, out], (e) => (e ? rej(e) : res())));
      const fresh = path.join(out, 'Houston Kart Sim.app'); if (!fs.existsSync(fresh)) throw new Error('update archive looks wrong');
      const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`, sh = path.join(tmp, 'swap.sh');
      fs.writeFileSync(sh, `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done\nrm -rf ${q(appPath + '.new')} && /usr/bin/ditto ${q(fresh)} ${q(appPath + '.new')} && rm -rf ${q(appPath)} && mv ${q(appPath + '.new')} ${q(appPath)}\n/usr/bin/xattr -cr ${q(appPath)} 2>/dev/null\nopen ${q(appPath)}\nrm -rf ${q(tmp)}\n`);
      spawn('/bin/bash', [sh], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      const setup = path.join(tmp, 'Houston-Kart-Sim-Setup.exe');
      await download(`https://github.com/${REPO}/releases/download/v${latest}/Houston-Kart-Sim-Setup.exe`, setup);
      const ps = `Start-Sleep -Seconds 2; Start-Process -FilePath '${setup.replace(/'/g, "''")}' -ArgumentList '/S' -Wait; Start-Process -FilePath '${process.execPath.replace(/'/g, "''")}'`;
      spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { detached: true, stdio: 'ignore' }).unref();
    } else return;
    app.quit();
  } catch (e) {
    const { response: r2 } = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Open download page', 'Close'], message: 'The update could not be installed automatically', detail: String(e.message || e) });
    if (r2 === 0) shell.openExternal(`https://github.com/${REPO}/releases/latest`);
  }
}

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('force_high_performance_gpu'); // use the discrete GPU on dual-GPU laptops
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function createWindow() {
  const win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 960, minHeight: 600,
    backgroundColor: '#07090c', title: 'Houston Kart Sim', show: false, autoHideMenuBar: true,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); setTimeout(() => checkForUpdate(win), 3000); });
  win.loadFile(path.join(__dirname, 'game', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
}

const isMac = process.platform === 'darwin';
Menu.setApplicationMenu(isMac
  ? Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'View', submenu: [{ role: 'togglefullscreen' }] }, { role: 'windowMenu' }])
  : null);

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
