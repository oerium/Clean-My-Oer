const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

function confirmStartup(app, root) {
  const id = process.env.OER_HEALTH_ID;
  if (!/^[a-f0-9]{32}$/.test(id) || app.getVersion() !== process.env.OER_VERSION) return;
  delete process.env.OER_HEALTH_ID;
  setTimeout(() => {
    const marker = path.join(root, 'upd-' + id, id + '.ps1.healthy');
    fs.writeFile(marker, 'ready', { flag: 'wx' }, error => {
      if (error) console.warn('Update acknowledgement failed', error.message);
    });
  }, 5000).unref();
}

async function prepare(root, job, folders, binary, argument) {
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  const id = crypto.randomBytes(16).toString('hex');
  const dir = path.join(root, 'upd-' + id);
  const script = path.join(dir, id + '.ps1');
  fs.mkdirSync(dir);
  try {
    fs.writeFileSync(script, fs.readFileSync(path.join(__dirname, 'apply-update.ps1')));
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script
    ], {
      detached: true, stdio: 'ignore', windowsHide: true,
      env: {
        ...process.env, OER_APP_EXE: portable || process.execPath,
        OER_INSTALLER: job.file, OER_SHA: job.sha, OER_VERSION: job.version,
        OER_PORTABLE: portable ? '1' : '0', OER_WAIT_PID: String(process.pid),
        OER_RELAUNCH: job.relaunch ? '1' : '0', OER_FOLDERS: folders,
        OER_BINARY: binary, OER_ARGUMENT: argument,
        OER_LOG_FILE: path.join(root, 'updates', 'updater.log')
      }
    });
    await new Promise((resolve, reject) => {
      const timer = setInterval(() => {
        if (fs.existsSync(script + '.ready')) finish();
      }, 100);
      const timeout = setTimeout(() => finish(new Error('Updater timed out')), 30000);
      function failed() { finish(new Error('Updater exited before verification')); }
      function finish(error) {
        clearInterval(timer);
        clearTimeout(timeout);
        child.off('exit', failed);
        child.off('error', finish);
        if (error) reject(error);
        else resolve();
      }
      child.once('error', finish);
      child.once('exit', failed);
    });
    if (job.canProceed && !job.canProceed()) throw new Error('Application busy');
    fs.writeFileSync(script + '.go', 'install');
    child.unref();
  } catch (error) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (cleanupError) {
      console.warn('Updater cleanup deferred', cleanupError.message);
    }
    throw error;
  }
}

module.exports = { prepare, confirmStartup };
