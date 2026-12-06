const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const isDev = !app.isPackaged;

// Resolve a real executable path so we can spawn WITHOUT a shell.
// Spawning with { shell: true } concatenates argv into one unescaped string,
// which (a) triggers DEP0190 and (b) breaks any argument containing spaces or
// leading dashes (e.g. refractive error "-1.50 DS" was split into a stray "DS"
// token, causing: "unrecognized arguments: DS DS").
let _uvPathCache = null;
function isNativeSpawnable(filePath) {
  if (process.platform !== 'win32') return true;
  const ext = path.extname(filePath).toUpperCase();
  // Node cannot safely spawn .cmd/.bat without a shell. Using a shell would
  // reintroduce argument splitting and DEP0190, so require a native executable.
  return ext !== '.CMD' && ext !== '.BAT';
}

function resolveExecutable(name) {
  const isWin = process.platform === 'win32';

  // Explicit override wins (e.g. UV_PATH=C:\tools\uv.exe).
  const override = process.env[`${name.toUpperCase()}_PATH`];
  if (override && fs.existsSync(override) && isNativeSpawnable(override)) return override;

  const exts = isWin
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean)
    : [''];
  // Prefer a native .exe over .cmd/.bat: Node 22 refuses to spawn .cmd/.bat
  // without a shell (post-CVE-2024-27980), which would reintroduce the bug.
  const orderedExts = isWin
    ? ['.EXE', ...exts.filter(e => e.toUpperCase() !== '.EXE')]
    : exts;

  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  // GUI-launched apps sometimes have a reduced PATH; add common install dirs.
  dirs.push(path.join(os.homedir(), '.local', 'bin'));
  if (isWin) {
    if (process.env.LOCALAPPDATA) {
      dirs.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'));
    }
    if (process.env.USERPROFILE) {
      dirs.push(path.join(process.env.USERPROFILE, 'scoop', 'shims'));
    }
  } else {
    dirs.push('/usr/local/bin', '/opt/homebrew/bin', '/usr/bin');
  }

  for (const dir of dirs) {
    const direct = path.join(dir, name);
    if (fs.existsSync(direct) && fs.statSync(direct).isFile() && isNativeSpawnable(direct)) return direct;
    for (const ext of orderedExts) {
      const candidate = path.join(dir, name + ext);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile() && isNativeSpawnable(candidate)) return candidate;
    }
  }
  return null;
}

function resolveUv() {
  if (_uvPathCache) return _uvPathCache;
  _uvPathCache = resolveExecutable('uv') || 'uv';
  return _uvPathCache;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    title: 'Gabor Therapy App',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  if (isDev) {
    win.loadURL('http://127.0.0.1:5174');
  } else {
    win.loadFile(path.join(rootDir, 'dist', 'index.html'));
  }
}

function appDataDir() {
  const base = process.env.LOCALAPPDATA || app.getPath('userData');
  const dir = path.join(base, 'GaborTherapyApp');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function runPython(args, inputJson = null) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      PYTHONPATH: path.join(rootDir, 'python') + path.delimiter + (process.env.PYTHONPATH || ''),
      GABOR_APP_DATA_DIR: appDataDir(),
      UV_CACHE_DIR: path.join(rootDir, '.uv-cache'),
      UV_PYTHON_INSTALL_DIR: path.join(rootDir, '.uv-python'),
      UV_LINK_MODE: 'copy'
    };
    const uvPath = resolveUv();
    const pythonArgs = args.map(value => String(value));
    // shell:false => args are passed as a real argv array. No concatenation,
    // no re-splitting on spaces, no shell-injection, no DEP0190 warning.
    const child = spawn(
      uvPath,
      ['run', '--python', '3.11', 'python', '-m', 'gabor_app.cli', ...pythonArgs],
      { cwd: rootDir, env, shell: false, windowsHide: true }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', data => (stdout += data.toString()));
    child.stderr.on('data', data => (stderr += data.toString()));
    child.on('error', err => {
      if (err && err.code === 'ENOENT') {
        reject(new Error(
          `Could not find a native 'uv' executable. Install uv and ensure uv.exe is on PATH, ` +
          `or set UV_PATH to uv.exe. Tried: ${uvPath}`
        ));
        return;
      }
      reject(err);
    });
    child.on('close', code => {
      if (code !== 0) {
        reject(new Error(stderr || stdout || `Python command failed with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        resolve({ ok: true, stdout, stderr });
      }
    });
    if (inputJson) {
      child.stdin.write(JSON.stringify(inputJson));
      child.stdin.end();
    }
  });
}

function textArg(value) {
  return value == null ? '' : String(value).trim();
}

function hasText(value) {
  return textArg(value).length > 0;
}

// Build "--flag=value" so argparse never mistakes a value that starts with a
// dash (e.g. "-1.50DS") for another option. With separate tokens, argparse
// only special-cases bare negative numbers like "-1.50"; a suffix such as
// "-1.50DS" would otherwise fail with "expected one argument".
function eqArg(flag, value) {
  return `${flag}=${textArg(value)}`;
}

ipcMain.handle('app:init', async () => runPython(['init-db']));

ipcMain.handle('patients:list', async () => runPython(['list-patients']));

ipcMain.handle('patients:save', async (_event, patient) => {
  const args = [
    'register-patient',
    '--mrd', textArg(patient.mrd_number),
    '--name', textArg(patient.name),
    '--dob', textArg(patient.date_of_birth),
    '--sex', textArg(patient.sex)
  ];
  if (hasText(patient.refractive_error_od)) args.push(eqArg('--od', patient.refractive_error_od));
  if (hasText(patient.refractive_error_os)) args.push(eqArg('--os', patient.refractive_error_os));
  if (hasText(patient.current_prescription)) args.push(eqArg('--prescription', patient.current_prescription));
  return runPython(args);
});

ipcMain.handle('calibration:save', async (_event, calibration) => {
  const args = [
    'save-calibration',
    '--device-name', calibration.device_name,
    '--screen-width-cm', String(calibration.screen_width_cm),
    '--viewing-distance-cm', String(calibration.viewing_distance_cm),
    '--resolution-width-px', String(calibration.resolution_width_px),
    '--resolution-height-px', String(calibration.resolution_height_px)
  ];
  if (calibration.frame_rate) args.push('--frame-rate', String(calibration.frame_rate));
  if (!calibration.fullscreen) args.push('--windowed');
  return runPython(args);
});

ipcMain.handle('sessions:list', async () => runPython(['list-sessions']));

ipcMain.handle('sessions:run', async (_event, payload) => {
  const tempDir = path.join(appDataDir(), 'pending');
  fs.mkdirSync(tempDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const configPath = path.join(tempDir, `${payload.module}-${stamp}.json`);
  const outputPath = path.join(tempDir, `${payload.module}-${stamp}-result.json`);
  fs.writeFileSync(configPath, JSON.stringify(payload.config, null, 2), 'utf-8');
  const args = ['run-session', configPath, outputPath, '--eye', payload.eye || 'binocular'];
  if (payload.patient_id) args.push('--patient-id', String(payload.patient_id));
  if (payload.calibration_id) args.push('--calibration-id', String(payload.calibration_id));
  if (payload.simulate) args.push('--simulate');
  return runPython(args);
});

ipcMain.handle('export:csv', async () => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Export trial CSV',
    defaultPath: path.join(os.homedir(), 'gabor_trials_export.csv'),
    filters: [{ name: 'CSV', extensions: ['csv'] }]
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  return runPython(['export-csv', '--output', filePath]);
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
