import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

// These browser scripts share a global scope. Preserve their initialization order.
const files = ['engine', 'native', 'audio', 'screen', 'app']
  .map(name => resolve(import.meta.dirname, '../src', name + '.ts'));

function compile(): string {
  const program = ts.createProgram(files, {
    strict: true, noEmitOnError: true, skipLibCheck: true, types: [],
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ES2020,
    newLine: ts.NewLineKind.LineFeed
  });
  const output: string[] = [];
  const result = program.emit(undefined, (_file, code) => output.push(code));
  if (result.emitSkipped || output.length !== files.length) {
    throw new Error(ts.formatDiagnostics(result.diagnostics, {
      getCurrentDirectory: process.cwd, getCanonicalFileName: name => name, getNewLine: () => '\n'
    }) || 'Incomplete TypeScript build');
  }
  return output.join('\n');
}

export const bundle = compile();

// The Docker smoke test and offline checks compare this output with the running player.
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === '--stdout') {
  process.stdout.write(bundle);
}
