import {spawn} from 'node:child_process';
import {bundle} from './tools/player.ts';

const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const service = spawn(python, ['-B', '-u', 'backend.py', ...process.argv.slice(2)], {
  cwd: import.meta.dirname, stdio: ['pipe', 'inherit', 'inherit']
});
service.on('error', error => {
  console.error('Cannot start the Python service. Check PYTHON.', error.message);
  process.exitCode = 1;
});
service.stdin.on('error', error => {
  if ((error as NodeJS.ErrnoException).code !== 'EPIPE') throw error;
});
service.stdin.end(bundle, 'utf8');
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => service.kill(signal));
}
service.on('close', (code, signal) => {
  process.exitCode = code === 0 || signal === 'SIGINT' || signal === 'SIGTERM' ? 0 : 1;
});
