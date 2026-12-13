// tds-dump / tds-apply 共通のプロジェクトファイル収集。
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse } from '../parser';

export interface LoadedFile {
  abs: string;
  rel: string;
  content: string;
}

export interface ProjectFiles {
  root: string;
  files: LoadedFile[];
}

export function failJson(code: string, message: string): never {
  process.stderr.write(JSON.stringify({ ok: false, error: { code, message } }) + '\n');
  process.exit(1);
}

export function collectTdsFiles(target: string): string[] {
  const stat = fs.statSync(target, { throwIfNoEntry: false });
  if (!stat) failJson('NOT_FOUND', `path not found: ${target}`);
  if (stat.isFile()) return target.toLowerCase().endsWith('.tds') ? [target] : [];
  const out: string[] = [];
  const skip = new Set(['node_modules', '.git', 'dist', 'build', 'release']);
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') && entry.name !== '.') continue;
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.tds')) out.push(full);
    }
  };
  walk(target);
  return out.sort();
}

export function readProjectFiles(target: string): ProjectFiles {
  const absFiles = collectTdsFiles(target);
  if (absFiles.length === 0) failJson('NO_TDS', `no .tds files found under: ${target}`);
  const stat = fs.statSync(target);
  const root = stat.isDirectory() ? target : path.dirname(target);
  const files = absFiles.map((abs) => ({
    abs,
    rel: path.relative(root, abs).split(path.sep).join('/'),
    content: fs.readFileSync(abs, 'utf8'),
  }));
  return { root, files };
}

// struct 名はファイル横断で参照されうるため、全ファイルから収集する。
export function collectStructNames(files: LoadedFile[]): Set<string> {
  const names = new Set<string>();
  const structRe = /^\s*struct\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
  for (const f of files) {
    for (const m of f.content.matchAll(structRe)) names.add(m[1]);
    try {
      const script = parse(f.content);
      for (const s of script.structs) names.add(s.name);
    } catch {
      // parse 失敗ファイルは正規表現ベースの収集のみ
    }
  }
  return names;
}

export function parseFile(content: string, knownStructs: Set<string>) {
  return parse(content, knownStructs);
}
