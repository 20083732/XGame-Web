const {spawnSync} = require('node:child_process');
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const args = ['-B', '-m', 'unittest', 'discover', '-s', 'tests/python', '-v'];
const result = spawnSync(python, args, {stdio: 'inherit'});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
