// Runs a pipeline Python script with the right interpreter on any OS:
// the project venv (pipeline/.venv) if it exists, otherwise the system Python
// (`py` on Windows, `python3` elsewhere). Usage: node pipeline/py.mjs <script.py> [args…]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const win = process.platform === 'win32';
const venv = fileURLToPath(new URL(win ? '.venv/Scripts/python.exe' : '.venv/bin/python', import.meta.url));
const python = existsSync(venv) ? venv : win ? 'py' : 'python3';

const { status, error } = spawnSync(python, process.argv.slice(2), { stdio: 'inherit' });
if (error) {
  console.error(`Could not start ${python}: ${error.message}`);
  process.exit(1);
}
process.exit(status ?? 1);
