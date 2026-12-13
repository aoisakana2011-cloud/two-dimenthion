// TDS プロジェクトを AST JSON として stdout にダンプする CLI。
// novelkit (Python) が subprocess 経由で利用する。詳細は docs/novelkit-api.md。
import * as path from 'node:path';
import { Script } from '../parser';
import { analyzeScript, Diagnostic } from '../checker/analyzer';
import { collectStructNames, failJson, parseFile, readProjectFiles } from './lib';

const SCHEMA = 'tds-ast/1';

interface DumpFileOk {
  path: string;
  content: string;
  script: unknown;
}
interface DumpFileErr {
  path: string;
  content: string;
  error: { message: string; line?: number; column?: number };
}
type DumpFile = DumpFileOk | DumpFileErr;

function usage(): never {
  process.stderr.write('usage: node dist/cli/tds-dump.js <file-or-dir> [--check] [--pretty]\n');
  process.exit(2);
}

function bigintReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint') return { $type: 'bigint', value: value.toString() };
  return value;
}

function serialize(script: Script): unknown {
  return JSON.parse(JSON.stringify(script, bigintReplacer));
}

function main(): void {
  const args = process.argv.slice(2);
  const positional: string[] = [];
  let check = false;
  let pretty = false;
  for (const arg of args) {
    if (arg === '--check') check = true;
    else if (arg === '--pretty') pretty = true;
    else if (arg === '--help' || arg === '-h') usage();
    else if (arg.startsWith('-')) failJson('BAD_ARG', `unknown option: ${arg}`);
    else positional.push(arg);
  }
  if (positional.length !== 1) usage();
  const target = path.resolve(positional[0]);

  const { root, files: loaded } = readProjectFiles(target);
  const knownStructs = collectStructNames(loaded);

  const files: DumpFile[] = [];
  const diagnostics: Diagnostic[] = [];
  const parsed = new Map<string, Script>();

  for (const f of loaded) {
    try {
      const script = parseFile(f.content, knownStructs);
      parsed.set(f.rel, script);
      files.push({ path: f.rel, content: f.content, script: serialize(script) });
    } catch (err) {
      const e = err as { message?: string; token?: { line?: number; column?: number } };
      files.push({
        path: f.rel,
        content: f.content,
        error: {
          message: e.message ?? String(err),
          ...(e.token?.line ? { line: e.token.line } : {}),
          ...(e.token?.column ? { column: e.token.column } : {}),
        },
      });
    }
  }

  if (check) {
    for (const [rel, script] of parsed) {
      try {
        diagnostics.push(...analyzeScript(script, rel));
      } catch {
        // per-file 解析失敗は diagnostics 化しない（error フィールドで報告済み）
      }
    }
  }

  const output = {
    schema: SCHEMA,
    ok: true,
    root,
    files,
    diagnostics,
  };
  process.stdout.write(JSON.stringify(output, bigintReplacer, pretty ? 2 : 0) + '\n');
}

main();
