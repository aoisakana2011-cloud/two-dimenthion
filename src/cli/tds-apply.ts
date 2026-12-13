// TDS プロジェクトへ編集 ops を適用する CLI。
// 検証（再 parse + analyzeScript）を全ファイル分通してから一括書き込みする。
// 失敗時は書き込み済みファイルを元に戻す。詳細は docs/novelkit-api.md。
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Expr, Script, Statement } from '../parser';
import { analyzeScript, Diagnostic } from '../checker/analyzer';
import { collectStructNames, failJson, parseFile, readProjectFiles } from './lib';

// ---------------------------------------------------------------------------
// types
// ---------------------------------------------------------------------------

interface Edit { start: number; end: number; text: string }

interface RenameOp {
  op: 'rename';
  kind: 'variable' | 'scene' | 'function' | 'character' | 'asset' | 'struct' | 'include';
  name: string;
  to: string;
  file?: string;
  container?: string;
}
interface ReplaceLinesOp {
  op: 'replace_lines';
  file: string;
  start_line: number;
  end_line: number;
  text: string;
}
interface ReplaceTextOp {
  op: 'replace_text';
  kind?: 'say';
  file?: string;
  scene?: string;
  speaker?: string;
  contains?: string;
  find?: string;
  replace: string;
  whole?: boolean;
}
interface InsertSayOp {
  op: 'insert_say';
  file?: string;
  scene: string;
  speaker?: string;
  text: string;
  after_line?: number;
  at?: 'start' | 'end' | 'before_goto';
  options?: Record<string, number | string>;
}
interface DeleteSayOp {
  op: 'delete_say';
  file?: string;
  scene?: string;
  speaker?: string;
  contains?: string;
}
interface SetGotoOp {
  op: 'set_goto';
  file?: string;
  scene?: string;   // このシーン内の goto のみ対象
  from?: string;    // 現在の遷移先でフィルタ（省略時は全 goto）
  to: string;       // 新しい遷移先（識別子または "path"）
}
type Op = RenameOp | ReplaceLinesOp | ReplaceTextOp | InsertSayOp | DeleteSayOp | SetGotoOp;

interface FileEntry {
  abs: string;
  rel: string;
  content: string;
  script: Script | null;
  parseError: { message: string; line?: number; column?: number } | null;
}

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

// ---------------------------------------------------------------------------
// source position helpers (UTF-16 code units, same as JS string index)
// ---------------------------------------------------------------------------

function lineStartOffsets(content: string): number[] {
  const starts = [0];
  for (let i = 0; i < content.length; i++) {
    if (content[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetOf(starts: number[], line: number | undefined, column: number | undefined): number {
  const l = line ?? 1;
  const c = column ?? 1;
  const lineStart = starts[l - 1];
  if (lineStart === undefined) throw new Error(`line ${l} out of range`);
  return lineStart + c - 1;
}

function lineRange(content: string, starts: number[], line: number | undefined): { text: string; start: number; end: number } {
  const l = line ?? 1;
  const s = starts[l - 1];
  if (s === undefined) throw new Error(`line ${l} out of range`);
  let e = content.indexOf('\n', s);
  if (e === -1) e = content.length;
  return { text: content.slice(s, e), start: s, end: e };
}

/** (line, column, length) の識別子を newText に置き換える edit を作る。 */
function spanEdit(content: string, starts: number[], line: number | undefined, column: number | undefined, length: number, newText: string): Edit {
  const start = offsetOf(starts, line, column);
  return { start, end: start + length, text: newText };
}

const REGEXP_ESC = /[.*+?^${}()|[\]\\]/g;

/** 宣言行上の `keyword name` 形式から name の span を探して edit 化。
 *  pattern はキーワード部分（例: /\bscene\s+/）にマッチさせ、
 *  その直後の空白を挟んだ name を特定する。 */
function declNameEdit(content: string, starts: number[], line: number | undefined, pattern: RegExp, name: string, to: string): Edit | null {
  const { text, start } = lineRange(content, starts, line);
  const m = pattern.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const nm = new RegExp(`^\\s*${name.replace(REGEXP_ESC, '\\$&')}\\b`).exec(rest);
  if (!nm) return null;
  const idx = m.index + m[0].length + nm[0].lastIndexOf(name);
  return { start: start + idx, end: start + idx + name.length, text: to };
}

// ---------------------------------------------------------------------------
// AST walkers
// ---------------------------------------------------------------------------

function childStatements(s: Statement): Statement[] {
  switch (s.kind) {
    case 'if':
      return [...s.body, ...s.elseIf.flatMap((b) => b.body), ...s.otherwise];
    case 'for':
    case 'forEach':
    case 'while':
    case 'parallel':
      return s.body;
    case 'choice':
      return (s.options as any[]).flatMap((o) => o.body as Statement[]);
    default:
      return [];
  }
}

function flattenStatements(list: Statement[]): Statement[] {
  const out: Statement[] = [];
  const rec = (stmts: Statement[]) => {
    for (const s of stmts) {
      out.push(s);
      rec(childStatements(s));
    }
  };
  rec(list);
  return out;
}

function flattenExpr(e: any): any[] {
  if (!e || typeof e !== 'object') return [];
  const out = [e];
  switch (e.kind) {
    case 'index':
      out.push(...flattenExpr(e.target), ...flattenExpr(e.key));
      break;
    case 'binary':
      out.push(...flattenExpr(e.left), ...flattenExpr(e.right));
      break;
    case 'unary':
      out.push(...flattenExpr(e.value));
      break;
    case 'call':
      for (const a of e.args || []) out.push(...flattenExpr(a));
      break;
    case 'dict':
      for (const en of e.entries || []) out.push(...flattenExpr(en.value));
      break;
    case 'list':
      for (const it of e.items || []) out.push(...flattenExpr(it));
      break;
  }
  return out;
}

function statementExprs(s: Statement): any[] {
  const out: any[] = [];
  const raw = s as any;
  switch (s.kind) {
    case 'declare':
      if (raw.initial) out.push(raw.initial);
      break;
    case 'set':
      out.push(raw.value);
      out.push(raw.target);
      break;
    case 'unset':
      out.push(raw.target);
      break;
    case 'command':
    case 'call':
      out.push(...(raw.args || []));
      break;
    case 'if':
      out.push(raw.condition?.expression);
      for (const b of raw.elseIf || []) out.push(b.condition?.expression);
      break;
    case 'for':
      out.push(raw.start, raw.stop, raw.step);
      break;
    case 'forEach':
      out.push(raw.iterable);
      break;
    case 'while':
      out.push(raw.condition?.expression);
      break;
    case 'choice':
      if (raw.prompt) out.push(raw.prompt);
      for (const o of raw.options || []) out.push(o.label);
      break;
    case 'return':
      if (raw.value) out.push(raw.value);
      break;
  }
  return out.filter(Boolean);
}

interface Unit {
  container: string;
  fileRel: string;
  abs: string;
  statements: Statement[];
}

function unitsOf(script: Script, rel: string, abs: string): Unit[] {
  const units: Unit[] = [];
  for (const sc of script.scenes || []) {
    units.push({
      container: `scene:${sc.name}`, fileRel: rel, abs,
      statements: (sc.body || []).map((s) => s as Statement),
    });
  }
  for (const fn of script.functions || []) {
    units.push({
      container: `fn:${fn.name}`, fileRel: rel, abs,
      statements: (fn.body || []).map((s) => s as Statement),
    });
  }
  // parser は globals と body に同一配列を入れるため globals のみ使う
  const top = (script.globals && script.globals.length ? script.globals : script.body) || [];
  units.push({
    container: 'global', fileRel: rel, abs,
    statements: top as Statement[],
  });
  return units;
}

// ---------------------------------------------------------------------------
// interpolation {name} / {name.field} inside string literals
// ---------------------------------------------------------------------------

const INTERP_RE = /\{([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\}/g;

function stringLiteralSpan(content: string, start: number): number {
  // start は開き引用符の位置。対応する閉じ引用符（エスケープ考慮）を返す。
  for (let i = start + 1; i < content.length; i++) {
    if (content[i] === '\\') { i++; continue; }
    if (content[i] === '"') return i;
  }
  return content.length;
}

function interpolationEdits(content: string, starts: number[], lit: any, old: string, to: string): Edit[] {
  if (lit?.kind !== 'literal' || typeof lit.value !== 'string' || !lit.value.includes('{')) return [];
  const start = offsetOf(starts, lit.line, lit.column);
  if (content[start] !== '"') return [];
  const end = stringLiteralSpan(content, start);
  const raw = content.slice(start, end + 1);
  const edits: Edit[] = [];
  INTERP_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INTERP_RE.exec(raw))) {
    const before = m.index > 0 ? raw[m.index - 1] : '';
    const after = raw[m.index + m[0].length] || '';
    if (before === '{' || after === '}') continue; // {{ }} エスケープ
    const firstSeg = m[1].split('.')[0];
    if (firstSeg !== old) continue;
    // 名前部分はマッチ先頭の old（最初のセグメント）
    edits.push({ start: start + m.index + 1, end: start + m.index + 1 + old.length, text: to });
  }
  return edits;
}

// ---------------------------------------------------------------------------
// rename collectors
// ---------------------------------------------------------------------------

interface Ctx {
  entries: FileEntry[];
  byRel: Map<string, FileEntry>;
  includeTargets: Map<string, Set<string>>;   // rel -> 直接 include する rel
  includers: Map<string, Set<string>>;        // rel -> 推移的に include する rel（逆到達）
  aliasToRel: Map<string, Map<string, string>>; // rel -> alias -> include 先 rel
}

const STD_INCLUDE = (p: string) => p === 'std*' || p.replaceAll('\\', '/').startsWith('std/');

function normIncludePath(p: string): string {
  return p.replaceAll('\\', '/').replace(/^\.\//, '');
}

/** include.path をプロジェクト内ファイルの rel に解決する。
 *  scenesRoot 基準なので rel 完全一致 → suffix 一致の順で一意に決める。 */
function resolveIncludeRel(entries: FileEntry[], includePath: string): string | undefined {
  const norm = normIncludePath(includePath);
  if (!norm || STD_INCLUDE(norm) || norm.includes('*')) return undefined;
  const exact = entries.filter((e) => e.rel === norm);
  if (exact.length === 1) return exact[0].rel;
  const suffix = entries.filter((e) => e.rel.endsWith('/' + norm));
  if (suffix.length === 1) return suffix[0].rel;
  return undefined;
}

function buildIncludeGraph(entries: FileEntry[]): Pick<Ctx, 'includeTargets' | 'includers' | 'aliasToRel'> {
  const includeTargets = new Map<string, Set<string>>();
  const aliasToRel = new Map<string, Map<string, string>>();
  for (const entry of entries) {
    const targets = new Set<string>();
    const aliases = new Map<string, string>();
    for (const inc of entry.script?.includes || []) {
      const target = resolveIncludeRel(entries, inc.path);
      if (!target) continue;
      targets.add(target);
      if (inc.alias) aliases.set(inc.alias, target);
    }
    includeTargets.set(entry.rel, targets);
    aliasToRel.set(entry.rel, aliases);
  }
  // 逆到達: includers(D) = D を推移的に include するファイル群
  const includers = new Map<string, Set<string>>();
  for (const [rel, targets] of includeTargets) {
    for (const t of targets) {
      const set = includers.get(t) || new Set<string>();
      set.add(rel);
      includers.set(t, set);
    }
  }
  // 推移閉包
  let changed = true;
  while (changed) {
    changed = false;
    for (const [rel, targets] of includeTargets) {
      for (const t of targets) {
        const direct = includers.get(t) || new Set<string>();
        for (const inc of includers.get(rel) || []) {
          if (!direct.has(inc)) { direct.add(inc); changed = true; }
        }
        includers.set(t, direct);
      }
    }
  }
  return { includeTargets, includers, aliasToRel };
}

/** fileRel が declRel のグローバル/キャラ/struct を参照可能か
 *  （同一ファイル、または declRel を推移的に include している） */
function canSee(ctx: Ctx, fileRel: string, declRel: string): boolean {
  return fileRel === declRel || (ctx.includers.get(declRel)?.has(fileRel) ?? false);
}

// ---------------------------------------------------------------------------
// variable rename: 字句スコープ解決
//
// スコープパス: "<fileRel>::<container>" + "/<blockKind>@<line>..."
// 例: "senario/main.tds::scene:intro/choice@40#1"
// 宣言は自分のスコープに属し、参照は「宣言スコープが参照スコープの prefix」
// かつ最長一致で解決する。トップレベル宣言（::<container> のみ）は同一
// ファイル内の全スコープから見え、include 先ファイルからも見える。
// ---------------------------------------------------------------------------

interface ScopeDecl {
  fileRel: string;
  abs: string;
  name: string;
  scope: string;       // 宣言が属するスコープパス
  line?: number;
  column?: number;
  global: boolean;     // トップレベル宣言（include 越しに見える）
}

interface ScopeRef {
  fileRel: string;
  scope: string;
  line?: number;
  column?: number;
  length: number;
}

interface InterpRef {
  fileRel: string;
  scope: string;
  lit: any;
}

/** 文の子ブロックを (scopeSuffix, statements) で列挙する */
function childScopes(s: Statement, scope: string): { scope: string; stmts: Statement[] }[] {
  const sid = `${s.kind}@${s.line ?? 0}`;
  const raw = s as any;
  switch (s.kind) {
    case 'if':
      return [
        { scope: `${scope}/${sid}`, stmts: s.body },
        ...s.elseIf.map((b, i) => ({ scope: `${scope}/${sid}#${i}`, stmts: b.body })),
        { scope: `${scope}/${sid}#else`, stmts: s.otherwise },
      ];
    case 'for':
    case 'forEach':
    case 'while':
    case 'parallel':
      return [{ scope: `${scope}/${sid}`, stmts: s.body }];
    case 'choice':
      return (raw.options || []).map((o: any, i: number) => ({ scope: `${scope}/${sid}#${i}`, stmts: o.body as Statement[] }));
    default:
      return [];
  }
}

/** 1ユニット内で name の宣言・参照・補間参照をスコープ付きで収集 */
function collectVarOccurrences(
  unit: Unit,
  name: string,
  decls: ScopeDecl[],
  refs: ScopeRef[],
  interps: InterpRef[],
): void {
  const root = `${unit.fileRel}::${unit.container}`;
  const rec = (stmts: Statement[], scope: string) => {
    for (const s of stmts) {
      const raw = s as any;
      const sid = `${s.kind}@${s.line ?? 0}`;
      // 宣言
      if (s.kind === 'declare' && raw.name === name) {
        decls.push({
          fileRel: unit.fileRel, abs: unit.abs, name, scope,
          line: raw.nameLine, column: raw.nameColumn,
          global: unit.container === 'global',
        });
      }
      // for/forEach のループ変数: ループ本体スコープに属する
      if ((s.kind === 'for' || s.kind === 'forEach') && raw.name === name) {
        decls.push({
          fileRel: unit.fileRel, abs: unit.abs, name,
          scope: `${scope}/${sid}`,
          line: raw.nameLine, column: raw.nameColumn,
          global: false,
        });
      }
      // 参照（式・代入先・補間）
      for (const top of statementExprs(s)) {
        for (const ex of flattenExpr(top)) {
          if (ex?.kind === 'variable' && ex.name === name) {
            refs.push({ fileRel: unit.fileRel, scope, line: ex.line, column: ex.column, length: name.length });
          } else if (ex?.kind === 'literal' && typeof ex.value === 'string' && ex.value.includes('{')) {
            interps.push({ fileRel: unit.fileRel, scope, lit: ex });
          }
        }
      }
      // 子ブロックへ
      for (const child of childScopes(s, scope)) rec(child.stmts, child.scope);
    }
  };
  rec(unit.statements, root);
}

function collectVariableRename(ctx: Ctx, op: RenameOp): Map<string, Edit[]> {
  const editsByFile = new Map<string, Edit[]>();
  const push = (rel: string, e: Edit) => {
    const arr = editsByFile.get(rel) || [];
    arr.push(e);
    editsByFile.set(rel, arr);
  };

  // パス1: 全ファイルの宣言を収集
  const decls: ScopeDecl[] = [];
  const unitsByFile = new Map<string, Unit[]>();
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    const units = unitsOf(entry.script, entry.rel, entry.abs);
    unitsByFile.set(entry.rel, units);
    // 関数パラメータも宣言として扱う（fn スコープ全体から見える）
    for (const fn of entry.script.functions || []) {
      for (const p of (fn.params || []) as any[]) {
        if (p.name !== op.name) continue;
        decls.push({
          fileRel: entry.rel, abs: entry.abs, name: op.name,
          scope: `${entry.rel}::fn:${fn.name}`,
          line: p.line, column: p.column, global: false,
        });
      }
    }
    for (const unit of units) {
      collectVarOccurrences(unit, op.name, decls, [], []);
    }
  }
  if (!decls.length) return editsByFile;

  // op.container 指定時はコンテナ名で宣言を絞る
  const activeDecls = op.container
    ? decls.filter((d) => d.scope.includes(`::${op.container}`) || d.scope.includes(`/${op.container}@`))
    : decls;
  if (!activeDecls.length) return editsByFile;

  // パス2: 参照を収集
  const refs: ScopeRef[] = [];
  const interps: InterpRef[] = [];
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    for (const unit of unitsByFile.get(entry.rel) || unitsOf(entry.script, entry.rel, entry.abs)) {
      collectVarOccurrences(unit, op.name, [], refs, interps);
    }
  }

  const startsCache = new Map<string, number[]>();
  const startsOf = (rel: string) => {
    let s = startsCache.get(rel);
    if (!s) { s = lineStartOffsets(ctx.byRel.get(rel)!.content); startsCache.set(rel, s); }
    return s;
  };

  const scopePrefix = (a: string, b: string) => a === b || b.startsWith(a + '/');

  /** 参照にマッチする最内側の宣言を返す */
  const matchDecl = (refFile: string, refScope: string): ScopeDecl | undefined => {
    let best: ScopeDecl | undefined;
    for (const d of activeDecls) {
      if (d.global) {
        // トップレベル宣言: 同一ファイルは全スコープ、include 越しは可視ファイルのみ
        const sameFile = d.fileRel === refFile;
        const visible = sameFile || canSee(ctx, refFile, d.fileRel);
        if (!visible) continue;
        // グローバルはスコープ prefix を要求しない（全域可視）
        if (!best || d.scope.length > best.scope.length) best = d;
      } else {
        // ローカル宣言: 同一ファイルかつ宣言スコープが参照スコープの prefix
        if (d.fileRel !== refFile) continue;
        if (!scopePrefix(d.scope, refScope)) continue;
        if (!best || d.scope.length > best.scope.length) best = d;
      }
    }
    return best;
  };

  // 宣言位置の edit
  for (const d of activeDecls) {
    const content = ctx.byRel.get(d.fileRel)!.content;
    push(d.fileRel, spanEdit(content, startsOf(d.fileRel), d.line, d.column, op.name.length, op.to));
  }

  // 変数参照の edit
  for (const r of refs) {
    if (!matchDecl(r.fileRel, r.scope)) continue;
    const content = ctx.byRel.get(r.fileRel)!.content;
    push(r.fileRel, spanEdit(content, startsOf(r.fileRel), r.line, r.column, r.length, op.to));
  }

  // 文字列補間 {name} の edit
  for (const it of interps) {
    if (!matchDecl(it.fileRel, it.scope)) continue;
    const content = ctx.byRel.get(it.fileRel)!.content;
    const starts = startsOf(it.fileRel);
    for (const e of interpolationEdits(content, starts, it.lit, op.name, op.to)) push(it.fileRel, e);
  }
  return editsByFile;
}

function collectSceneRename(ctx: Ctx, op: RenameOp): Map<string, Edit[]> {
  const editsByFile = new Map<string, Edit[]>();
  const push = (rel: string, e: Edit) => {
    const arr = editsByFile.get(rel) || [];
    arr.push(e);
    editsByFile.set(rel, arr);
  };
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    const content = entry.content;
    const starts = lineStartOffsets(content);
    let hasDecl = false;
    for (const sc of entry.script.scenes || []) {
      if (sc.name !== op.name) continue;
      hasDecl = true;
      const e = declNameEdit(content, starts, sc.line, /\bscene\s+/, op.name, op.to);
      if (e) push(entry.rel, e);
    }
    if (!hasDecl) continue;
    // このファイル内の全 goto を更新（ローカル scene 参照は同一ファイル内で解決される）
    for (const unit of unitsOf(entry.script, entry.rel, entry.abs)) {
      for (const st of flattenStatements(unit.statements)) {
        if (st.kind !== 'goto' || (st as any).scene !== op.name) continue;
        const { text, start } = lineRange(content, starts, st.line);
        const m = /\bgoto\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(text);
        if (m && m[1] === op.name) {
          push(entry.rel, { start: start + m.index + m[0].length - op.name.length, end: start + m.index + m[0].length, text: op.to });
        }
      }
    }
  }
  return editsByFile;
}

function collectFunctionRename(ctx: Ctx, op: RenameOp): Map<string, Edit[]> {
  const editsByFile = new Map<string, Edit[]>();
  const push = (rel: string, e: Edit) => {
    const arr = editsByFile.get(rel) || [];
    arr.push(e);
    editsByFile.set(rel, arr);
  };
  // 宣言を集める: {fileRel, abs, line}
  const decls: { rel: string; abs: string; line: number | undefined }[] = [];
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    const starts = lineStartOffsets(entry.content);
    for (const fn of entry.script.functions || []) {
      if (fn.name !== op.name) continue;
      decls.push({ rel: entry.rel, abs: entry.abs, line: fn.line });
      const e = declNameEdit(entry.content, starts, fn.line, /\bfn\s+/, op.name, op.to);
      if (e) push(entry.rel, e);
    }
  }
  if (!decls.length) return editsByFile;

  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    const content = entry.content;
    const starts = lineStartOffsets(content);
    const aliases = ctx.aliasToRel.get(entry.rel) || new Map();
    for (const unit of unitsOf(entry.script, entry.rel, entry.abs)) {
      for (const st of flattenStatements(unit.statements)) {
        for (const top of statementExprs(st)) {
          for (const ex of flattenExpr(top)) {
            if (ex?.kind !== 'call' || typeof ex.name !== 'string') continue;
            const callName = ex.name as string;
            const lastDot = callName.lastIndexOf('.');
            const lastSeg = lastDot === -1 ? callName : callName.slice(lastDot + 1);
            if (lastSeg !== op.name) continue;
            if (lastDot === -1) {
              // 非修飾呼び出しは同一ファイルの関数のみ
              if (decls.some((d) => d.rel === entry.rel)) {
                push(entry.rel, spanEdit(content, starts, ex.line, ex.column, op.name.length, op.to));
              }
            } else {
              // 修飾呼び出し: alias が宣言ファイルを指す場合のみ
              const alias = callName.slice(0, lastDot);
              const resolved = aliases.get(alias);
              if (resolved && decls.some((d) => d.rel === resolved)) {
                const segCol = ex.column + lastDot + 1;
                push(entry.rel, spanEdit(content, starts, ex.line, segCol, op.name.length, op.to));
              }
            }
          }
        }
      }
    }
  }
  return editsByFile;
}

function collectCharacterRename(ctx: Ctx, op: RenameOp): Map<string, Edit[]> {
  const editsByFile = new Map<string, Edit[]>();
  const push = (rel: string, e: Edit) => {
    const arr = editsByFile.get(rel) || [];
    arr.push(e);
    editsByFile.set(rel, arr);
  };
  // character は include で伝播するため、宣言ファイルを推移的に
  // include しているファイルの参照も更新対象
  const declFiles = new Set<string>();
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    for (const ch of entry.script.characters || []) {
      if (ch.name !== op.name) continue;
      declFiles.add(entry.rel);
      const content = entry.content;
      const starts = lineStartOffsets(content);
      const e = declNameEdit(content, starts, ch.line, /\bcharacter\s+/, op.name, op.to);
      if (e) push(entry.rel, e);
    }
  }
  if (!declFiles.size) return editsByFile;
  const visible = (rel: string) => [...declFiles].some((d) => canSee(ctx, rel, d));
  for (const entry of ctx.entries) {
    if (!entry.script || !visible(entry.rel)) continue;
    if (op.file && entry.rel !== op.file) continue;
    const content = entry.content;
    const starts = lineStartOffsets(content);
    for (const unit of unitsOf(entry.script, entry.rel, entry.abs)) {
      for (const st of flattenStatements(unit.statements)) {
        const raw = st as any;
        // say の単語話者（引用符付きは対象外）
        if (st.kind === 'command' && raw.name === 'say') {
          const spk = raw.args?.[0];
          if (spk?.kind === 'literal' && spk.value === op.name && !spk.quotedSpeaker) {
            const { text, start } = lineRange(content, starts, st.line);
            const m = /\bsay\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(text);
            if (m && m[1] === op.name) {
              push(entry.rel, { start: start + m.index + m[0].length - op.name.length, end: start + m.index + m[0].length, text: op.to });
            }
          }
          continue;
        }
        // show/hide/move の character.pose / character 参照
        if (st.kind === 'command' && ['show', 'hide', 'move'].includes(raw.name)) {
          const arg0 = raw.args?.[0];
          if (arg0?.kind === 'literal' && typeof arg0.value === 'string') {
            const v = arg0.value as string;
            if (v === op.name || v.startsWith(op.name + '.')) {
              const off = offsetOf(starts, arg0.line, arg0.column);
              if (content[off] !== '"') {
                push(entry.rel, { start: off, end: off + op.name.length, text: op.to });
              }
            }
          }
        }
      }
    }
  }
  return editsByFile;
}

function collectAssetRename(ctx: Ctx, op: RenameOp): Map<string, Edit[]> {
  const editsByFile = new Map<string, Edit[]>();
  const push = (rel: string, e: Edit) => {
    const arr = editsByFile.get(rel) || [];
    arr.push(e);
    editsByFile.set(rel, arr);
  };
  // asset ID は checker 上ファイルスコープ（ctx.assets は script.assets のみ）
  // のため、宣言を持つファイル内の参照だけを更新する
  const declFiles = new Set<string>();
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    for (const a of entry.script.assets || []) {
      if (a.name !== op.name) continue;
      declFiles.add(entry.rel);
      const content = entry.content;
      const starts = lineStartOffsets(content);
      const e = declNameEdit(content, starts, a.line, /\basset\s+\w+\s+/, op.name, op.to);
      if (e) push(entry.rel, e);
    }
  }
  for (const entry of ctx.entries) {
    if (!entry.script || !declFiles.has(entry.rel)) continue;
    if (op.file && entry.rel !== op.file) continue;
    const content = entry.content;
    const starts = lineStartOffsets(content);
    for (const unit of unitsOf(entry.script, entry.rel, entry.abs)) {
      for (const st of flattenStatements(unit.statements)) {
        if (st.kind !== 'command') continue;
        const raw = st as any;
        if (raw.name === 'say') continue;
        for (const arg of raw.args || []) {
          for (const ex of flattenExpr(arg)) {
            if (ex?.kind === 'literal' && ex.value === op.name && typeof ex.line === 'number') {
              const off = offsetOf(starts, ex.line, ex.column);
              if (content[off] !== '"') {
                push(entry.rel, { start: off, end: off + op.name.length, text: op.to });
              }
            }
          }
        }
      }
    }
  }
  return editsByFile;
}

function collectStructRename(ctx: Ctx, op: RenameOp): Map<string, Edit[]> {
  const editsByFile = new Map<string, Edit[]>();
  const push = (rel: string, e: Edit) => {
    const arr = editsByFile.get(rel) || [];
    arr.push(e);
    editsByFile.set(rel, arr);
  };
  const esc = op.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const nameRe = new RegExp(`\\b${esc}\\b`);
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    const content = entry.content;
    const starts = lineStartOffsets(content);
    for (const st of entry.script.structs || []) {
      if (st.name !== op.name) continue;
      const e = declNameEdit(content, starts, st.line, /\bstruct\s+/, op.name, op.to);
      if (e) push(entry.rel, e);
    }
    // 変数宣言の型位置: `Old` の直後に ` 変数名 =` が続く出現を型とみなす
    // （コメントや変数名自身との誤爆を防ぐ）
    const declTypeRe = new RegExp(`\\b${esc}\\b(?=\\s+[A-Za-z_][A-Za-z0-9_]*\\s*=)`);
    for (const unit of unitsOf(entry.script, entry.rel, entry.abs)) {
      for (const s of flattenStatements(unit.statements)) {
        if (s.kind !== 'declare') continue;
        const t = (s as any).type;
        const isStruct = typeof t === 'object' && t?.kind === 'struct' && t.name === op.name;
        if (!isStruct) continue;
        const { text, start } = lineRange(content, starts, s.line);
        const m = declTypeRe.exec(text);
        if (m) push(entry.rel, { start: start + m.index, end: start + m.index + op.name.length, text: op.to });
      }
    }
    // fn 引数型 `name: Old` / 戻り値型 `-> Old`
    for (const fn of entry.script.functions || []) {
      const params = (fn.params || []) as any[];
      for (const p of params) {
        const pt = p.type;
        const isStruct = typeof pt === 'object' && pt?.kind === 'struct' && pt.name === op.name;
        if (!isStruct) continue;
        const { text, start } = lineRange(content, starts, p.line);
        const re = new RegExp(`\\b${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*${esc}\\b`);
        const m = re.exec(text);
        if (m) {
          const idx = m.index + m[0].length - op.name.length;
          push(entry.rel, { start: start + idx, end: start + idx + op.name.length, text: op.to });
        }
      }
      const rt = fn.returnType as any;
      if (typeof rt === 'object' && rt?.kind === 'struct' && rt.name === op.name) {
        const fnLine = fn.line ?? 1;
        // 署名は fn 行から本体最初の文の行の手前まで。複数行署名に対応するため
        // 固定行数ではなく本体先頭行を上限にする
        const bodyStart = (fn.body?.[0] as any)?.line;
        const lastSigLine = typeof bodyStart === 'number' ? bodyStart : fnLine + 60;
        for (let ln = fnLine; ln < lastSigLine; ln++) {
          const { text, start } = lineRange(content, starts, ln);
          const m = new RegExp(`->\\s*${esc}\\b`).exec(text);
          if (m) {
            const idx = m.index + m[0].length - op.name.length;
            push(entry.rel, { start: start + idx, end: start + idx + op.name.length, text: op.to });
            break;
          }
        }
      }
    }
  }
  return editsByFile;
}

function collectIncludeRename(ctx: Ctx, op: RenameOp): Map<string, Edit[]> {
  const editsByFile = new Map<string, Edit[]>();
  const push = (rel: string, e: Edit) => {
    const arr = editsByFile.get(rel) || [];
    arr.push(e);
    editsByFile.set(rel, arr);
  };
  const matchedFiles = new Set<string>();
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    const content = entry.content;
    const starts = lineStartOffsets(content);
    // include 宣言側
    for (const inc of entry.script.includes || []) {
      if (inc.alias !== op.name) continue;
      matchedFiles.add(entry.rel);
      const { text, start, end } = lineRange(content, starts, inc.line);
      const m = /\bas\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(text);
      if (m && m[1] === op.name) {
        push(entry.rel, { start: start + m.index + m[0].length - op.name.length, end: start + m.index + m[0].length, text: op.to });
      } else {
        // `as` が無い（デフォルト alias）→ 行末に ` as <to>` を追加
        const insertAt = end;
        push(entry.rel, { start: insertAt, end: insertAt, text: ` as ${op.to}` });
      }
    }
    // 修飾呼び出し `alias.fn`（include が一致したファイル内のみ）
    if (!matchedFiles.has(entry.rel)) continue;
    for (const unit of unitsOf(entry.script, entry.rel, entry.abs)) {
      for (const st of flattenStatements(unit.statements)) {
        for (const top of statementExprs(st)) {
          for (const ex of flattenExpr(top)) {
            if (ex?.kind !== 'call' || typeof ex.name !== 'string') continue;
            const callName = ex.name as string;
            if (callName === op.name || !callName.startsWith(op.name + '.')) continue;
            push(entry.rel, spanEdit(content, starts, ex.line, ex.column, op.name.length, op.to));
          }
        }
      }
    }
  }
  return editsByFile;
}

// ---------------------------------------------------------------------------
// replace_text: say 本文の文字列置換
// ---------------------------------------------------------------------------

/** TDS 文字列リテラル用の最小エスケープ（\\ " 改行） */
function escapeTdsString(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r\n/g, '\\n')
    .replace(/\r/g, '\\n')
    .replace(/\n/g, '\\n');
}

interface TextResult {
  edits: Map<string, Edit[]>;
  matched: number;
  skipped: number;
}

function collectReplaceText(ctx: Ctx, op: ReplaceTextOp): TextResult {
  const editsByFile = new Map<string, Edit[]>();
  const push = (rel: string, e: Edit) => {
    const arr = editsByFile.get(rel) || [];
    arr.push(e);
    editsByFile.set(rel, arr);
  };
  if (op.kind && op.kind !== 'say') failJson('BAD_OP', `replace_text kind '${op.kind}' is not supported (only 'say')`);
  if (!op.whole && (typeof op.find !== 'string' || op.find === '')) {
    failJson('BAD_OP', 'replace_text requires find (non-empty) unless whole:true');
  }
  if (typeof op.replace !== 'string') failJson('BAD_OP', 'replace_text requires replace:string');

  let matched = 0;
  let skipped = 0;
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    const content = entry.content;
    const starts = lineStartOffsets(content);
    for (const unit of unitsOf(entry.script, entry.rel, entry.abs)) {
      if (op.scene && unit.container !== `scene:${op.scene}`) continue;
      for (const st of flattenStatements(unit.statements)) {
        const raw = st as any;
        if (st.kind !== 'command' || raw.name !== 'say') continue;
        const spk = raw.args?.[0];
        if (op.speaker !== undefined) {
          if (spk?.kind !== 'literal' || spk.value !== op.speaker) continue;
        }
        const textExpr = raw.args?.[1];
        if (textExpr?.kind !== 'literal' || typeof textExpr.value !== 'string') {
          skipped++;
          continue;
        }
        const cooked: string = textExpr.value;
        if (op.contains !== undefined && !cooked.includes(op.contains)) continue;
        const next = op.whole
          ? op.replace
          : cooked.split(op.find!).join(op.replace);
        if (next === cooked) continue;
        // リテラルトークンの内側（引用符の間）を escaped 文字列で置き換える
        const start = offsetOf(starts, textExpr.line, textExpr.column);
        if (content[start] !== '"') { skipped++; continue; }
        const close = stringLiteralSpan(content, start);
        push(entry.rel, { start: start + 1, end: close, text: escapeTdsString(next) });
        matched++;
      }
    }
  }
  return { edits: editsByFile, matched, skipped };
}

// ---------------------------------------------------------------------------
// insert_say / delete_say / set_goto
// ---------------------------------------------------------------------------

interface SayHit {
  entry: FileEntry;
  unit: Unit;
  st: Statement;
  raw: any;
  starts: number[];
  content: string;
}

function* iterSays(ctx: Ctx, file: string | undefined, scene: string | undefined): Generator<SayHit> {
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (file && entry.rel !== file) continue;
    const starts = lineStartOffsets(entry.content);
    for (const unit of unitsOf(entry.script, entry.rel, entry.abs)) {
      if (scene && unit.container !== `scene:${scene}`) continue;
      for (const st of flattenStatements(unit.statements)) {
        const raw = st as any;
        if (st.kind === 'command' && raw.name === 'say') {
          yield { entry, unit, st, raw, starts, content: entry.content };
        }
      }
    }
  }
}

function sayTextExpr(hit: SayHit): any {
  return hit.raw.args?.[1];
}

function collectInsertSay(ctx: Ctx, op: InsertSayOp): TextResult {
  const editsByFile = new Map<string, Edit[]>();
  // scene を一意に特定
  const candidates: { entry: FileEntry; sc: any }[] = [];
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    for (const sc of entry.script.scenes || []) {
      if (sc.name === op.scene) candidates.push({ entry, sc });
    }
  }
  if (!candidates.length) failJson('SCENE_NOT_FOUND', `scene '${op.scene}' not found`);
  if (candidates.length > 1) failJson('AMBIGUOUS', `scene '${op.scene}' found in ${candidates.length} files; specify file`);
  const { entry, sc } = candidates[0];
  const content = entry.content;
  const starts = lineStartOffsets(content);

  let offset: number;
  if (op.after_line !== undefined) {
    if (!Number.isInteger(op.after_line) || op.after_line < (sc.line ?? 1) || op.after_line >= (sc.endLine ?? sc.line ?? 1)) {
      failJson('BAD_OP', `after_line ${op.after_line} is outside scene '${op.scene}' (${sc.line}-${sc.endLine})`);
    }
    offset = offsetOf(starts, op.after_line + 1, 1);
  } else {
    const at = op.at ?? 'before_goto';
    const body = (sc.body || []) as Statement[];
    const last = body[body.length - 1];
    if (at === 'start') {
      offset = offsetOf(starts, (sc.line ?? 1) + 1, 1);
    } else if (at === 'before_goto' && last?.kind === 'goto') {
      offset = offsetOf(starts, last.line ?? (sc.endLine ?? 1), 1);
    } else {
      // シーン末尾（閉じ } の行頭）の直前に挿入
      offset = offsetOf(starts, sc.endLine ?? sc.line, 1);
    }
  }

  const speaker = op.speaker ?? 'narrator';
  const speakerSrc = IDENT_RE.test(speaker) ? speaker : `"${escapeTdsString(speaker)}"`;
  let line = `  say ${speakerSrc} "${escapeTdsString(op.text ?? '')}"`;
  for (const [k, v] of Object.entries(op.options || {})) {
    if (!['opacity', 'size', 'alpha', 'color'].includes(k)) failJson('BAD_OP', `invalid say option '${k}'`);
    line += typeof v === 'number' ? ` ${k} ${v}` : ` ${k} "${escapeTdsString(String(v))}"`;
  }
  line += '\n';

  const arr = editsByFile.get(entry.rel) || [];
  arr.push({ start: offset, end: offset, text: line });
  editsByFile.set(entry.rel, arr);
  return { edits: editsByFile, matched: 1, skipped: 0 };
}

function collectDeleteSay(ctx: Ctx, op: DeleteSayOp): TextResult {
  const editsByFile = new Map<string, Edit[]>();
  const push = (rel: string, e: Edit) => {
    const arr = editsByFile.get(rel) || [];
    arr.push(e);
    editsByFile.set(rel, arr);
  };
  let matched = 0;
  let skipped = 0;
  for (const hit of iterSays(ctx, op.file, op.scene)) {
    const { entry, st, raw, starts, content } = hit;
    const spk = raw.args?.[0];
    if (op.speaker !== undefined && (spk?.kind !== 'literal' || spk.value !== op.speaker)) continue;
    const textExpr = sayTextExpr(hit);
    if (op.contains !== undefined) {
      if (textExpr?.kind === 'literal' && typeof textExpr.value === 'string') {
        if (!textExpr.value.includes(op.contains)) continue;
      } else {
        skipped++;
        continue;
      }
    }
    // say は実質1行。行全体（末尾改行含む）を削除する
    const line = st.line ?? 1;
    const start = offsetOf(starts, line, 1);
    const nextLineStart = starts[line]; // line は1-based → starts[line] は次行頭
    const end = nextLineStart ?? content.length;
    push(entry.rel, { start, end, text: '' });
    matched++;
  }
  return { edits: editsByFile, matched, skipped };
}

function collectSetGoto(ctx: Ctx, op: SetGotoOp): TextResult {
  const editsByFile = new Map<string, Edit[]>();
  const push = (rel: string, e: Edit) => {
    const arr = editsByFile.get(rel) || [];
    arr.push(e);
    editsByFile.set(rel, arr);
  };
  // `to` は識別子または "quoted path"
  const toIsQuoted = /^".*"$/.test(op.to);
  if (!toIsQuoted && !IDENT_RE.test(op.to)) failJson('BAD_OP', `set_goto to must be identifier or "path": ${op.to}`);
  let matched = 0;
  for (const entry of ctx.entries) {
    if (!entry.script) continue;
    if (op.file && entry.rel !== op.file) continue;
    const content = entry.content;
    const starts = lineStartOffsets(content);
    for (const unit of unitsOf(entry.script, entry.rel, entry.abs)) {
      if (op.scene && unit.container !== `scene:${op.scene}`) continue;
      for (const st of flattenStatements(unit.statements)) {
        if (st.kind !== 'goto') continue;
        const target = (st as any).scene as string;
        if (op.from !== undefined && target !== op.from) continue;
        const { text, start } = lineRange(content, starts, st.line);
        const m = /\bgoto\s+("[^"]*"|[A-Za-z_][A-Za-z0-9_]*)/.exec(text);
        if (!m) continue;
        const nameStart = start + m.index + m[0].length - m[1].length;
        push(entry.rel, { start: nameStart, end: nameStart + m[1].length, text: op.to });
        matched++;
      }
    }
  }
  return { edits: editsByFile, matched, skipped: 0 };
}

// ---------------------------------------------------------------------------
// op application
// ---------------------------------------------------------------------------

function applyReplaceLines(ctx: Ctx, op: ReplaceLinesOp): Map<string, Edit[]> {
  const entry = ctx.byRel.get(op.file);
  if (!entry) failJson('FILE_NOT_FOUND', `file not found in project: ${op.file}`);
  const content = entry.content;
  const starts = lineStartOffsets(content);
  const lineCount = starts.length;
  const { start_line: s, end_line: e } = op;
  if (!Number.isInteger(s) || !Number.isInteger(e)) failJson('BAD_OP', 'start_line/end_line must be integers');
  if (s < 1 || e > lineCount || e < s - 1) {
    failJson('BAD_OP', `invalid line range ${s}-${e} (file has ${lineCount} lines)`);
  }
  const startOff = offsetOf(starts, s, 1);
  const endOff = e >= lineCount ? content.length : starts[e]; // e==lineCount → EOF; e<lineCount → start of line e+1
  let text = op.text;
  if (endOff < content.length && text.length && !text.endsWith('\n')) text += '\n';
  return new Map([[op.file, [{ start: startOff, end: endOff, text }]]]);
}

function collectRename(ctx: Ctx, op: RenameOp): Map<string, Edit[]> {
  if (!IDENT_RE.test(op.to)) failJson('BAD_OP', `rename target must be an identifier: ${op.to}`);
  if (op.name === op.to) failJson('BAD_OP', 'name and to are identical');
  switch (op.kind) {
    case 'variable': return collectVariableRename(ctx, op);
    case 'scene': return collectSceneRename(ctx, op);
    case 'function': return collectFunctionRename(ctx, op);
    case 'character': return collectCharacterRename(ctx, op);
    case 'asset': return collectAssetRename(ctx, op);
    case 'struct': return collectStructRename(ctx, op);
    case 'include': return collectIncludeRename(ctx, op);
    default: failJson('BAD_OP', `unknown rename kind: ${(op as any).kind}`);
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function usage(): never {
  process.stderr.write('usage: node dist/cli/tds-apply.js <file-or-dir> --ops <ops.json|-> [--dry-run] [--pretty]\n');
  process.exit(2);
}

function main(): void {
  const args = process.argv.slice(2);
  const positional: string[] = [];
  let opsPath: string | null = null;
  let dryRun = false;
  let pretty = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--ops') opsPath = args[++i];
    else if (a === '--dry-run') dryRun = true;
    else if (a === '--pretty') pretty = true;
    else if (a === '--help' || a === '-h') usage();
    else if (a.startsWith('-')) failJson('BAD_ARG', `unknown option: ${a}`);
    else positional.push(a);
  }
  if (positional.length !== 1 || !opsPath) usage();
  const target = path.resolve(positional[0]);

  const opsRaw = opsPath === '-'
    ? fs.readFileSync(0, 'utf8')
    : fs.readFileSync(opsPath, 'utf8');
  let opsDoc: any;
  try {
    opsDoc = JSON.parse(opsRaw);
  } catch (e) {
    failJson('BAD_OPS', `ops JSON parse error: ${(e as Error).message}`);
  }
  const ops: Op[] = Array.isArray(opsDoc) ? opsDoc : opsDoc?.ops;
  if (!Array.isArray(ops)) failJson('BAD_OPS', 'ops must be an array or {"ops": [...]}');

  const { files: loaded } = readProjectFiles(target);
  const knownStructs = collectStructNames(loaded);

  const entries: FileEntry[] = loaded.map((f) => {
    try {
      return { ...f, script: parseFile(f.content, knownStructs), parseError: null };
    } catch (err) {
      const e = err as { message?: string; token?: { line?: number; column?: number } };
      return {
        ...f, script: null,
        parseError: { message: e.message ?? String(err), line: e.token?.line, column: e.token?.column },
      };
    }
  });

  const byRel = new Map(entries.map((e) => [e.rel, e]));
  const graph = buildIncludeGraph(entries);
  const ctx: Ctx = { entries, byRel, ...graph };

  // edits 収集
  const editsByFile = new Map<string, Edit[]>();
  let matched = 0;
  let skipped = 0;
  const merge = (m: Map<string, Edit[]>) => {
    for (const [rel, edits] of m) {
      const arr = editsByFile.get(rel) || [];
      arr.push(...edits);
      editsByFile.set(rel, arr);
    }
  };
  for (const op of ops) {
    if (!op || typeof op !== 'object' || typeof (op as any).op !== 'string') {
      failJson('BAD_OPS', `invalid op: ${JSON.stringify(op)}`);
    }
    if ((op as any).op === 'replace_lines') merge(applyReplaceLines(ctx, op as ReplaceLinesOp));
    else if ((op as any).op === 'replace_text') {
      const r = collectReplaceText(ctx, op as ReplaceTextOp);
      merge(r.edits);
      matched += r.matched;
      skipped += r.skipped;
    }
    else if ((op as any).op === 'insert_say') {
      const r = collectInsertSay(ctx, op as InsertSayOp);
      merge(r.edits);
      matched += r.matched;
    }
    else if ((op as any).op === 'delete_say') {
      const r = collectDeleteSay(ctx, op as DeleteSayOp);
      merge(r.edits);
      matched += r.matched;
      skipped += r.skipped;
    }
    else if ((op as any).op === 'set_goto') {
      const r = collectSetGoto(ctx, op as SetGotoOp);
      merge(r.edits);
      matched += r.matched;
    }
    else if ((op as any).op === 'rename') merge(collectRename(ctx, op as RenameOp));
    else failJson('BAD_OPS', `unknown op: ${(op as any).op}`);
  }

  // 新 contents を計算
  const newContents = new Map<string, string>();
  const perFileEdits: { rel: string; count: number }[] = [];
  const diagnostics: Diagnostic[] = [];
  for (const [rel, edits] of editsByFile) {
    const entry = byRel.get(rel)!;
    const sorted = [...edits].sort((a, b) => b.start - a.start);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].end > sorted[i - 1].start) {
        failJson('OP_OVERLAP', `overlapping edits in ${rel}`);
      }
    }
    let content = entry.content;
    for (const e of sorted) content = content.slice(0, e.start) + e.text + content.slice(e.end);
    newContents.set(rel, content);
    perFileEdits.push({ rel, count: edits.length });
  }

  // 検証: 変更ファイルを再 parse + analyze。
  // 適用「前」の診断と比較し、新規エラーのみを失敗条件にする
  // （既存エラーを持つプロジェクトでも編集できるようにする）。
  // 行番号を含む診断でも before/after を比較できるよう、位置情報を除いたキーにする
  const diagKey = (d: Diagnostic) =>
    `${d.file}|${d.code}|${d.message.replace(/^line \d+, column \d+:\s*/, '').replace(/\([^)]*\.tds\)/g, '')}`;
  const beforeErrors = new Set<string>();
  for (const entry of entries) {
    if (!entry.script) continue;
    try {
      for (const d of analyzeScript(entry.script, entry.rel)) {
        if (d.severity === 'error') beforeErrors.add(diagKey(d));
      }
    } catch { /* per-file 解析失敗は無視 */ }
  }

  const afterDiagnostics: Diagnostic[] = [];
  for (const [rel, content] of newContents) {
    try {
      const script = parseFile(content, knownStructs);
      try {
        afterDiagnostics.push(...analyzeScript(script, rel));
      } catch {
        // analyzer 失敗は parse 成功なら致命的でない
      }
    } catch (err) {
      const e = err as { message?: string; token?: { line?: number; column?: number } };
      afterDiagnostics.push({
        code: 'parse', severity: 'error',
        message: e.message ?? String(err),
        file: rel, line: e.token?.line ?? 1, column: e.token?.column ?? 1,
      } as Diagnostic);
    }
  }
  diagnostics.push(...afterDiagnostics);
  const errors = afterDiagnostics.filter(
    (d) => d.severity === 'error' && !beforeErrors.has(diagKey(d)),
  );
  if (errors.length) {
    process.stdout.write(JSON.stringify({
      ok: false,
      error: { code: 'VALIDATION_FAILED', message: `${errors.length} new error(s) after apply` },
      diagnostics: afterDiagnostics,
    }, null, pretty ? 2 : 0) + '\n');
    process.exit(1);
  }

  if (!dryRun) {
    const written: string[] = [];
    try {
      for (const [rel, content] of newContents) {
        fs.writeFileSync(byRel.get(rel)!.abs, content, 'utf8');
        written.push(rel);
      }
    } catch (err) {
      // ロールバック: 書き込み済みを元に戻す
      for (const rel of written) {
        try { fs.writeFileSync(byRel.get(rel)!.abs, byRel.get(rel)!.content, 'utf8'); } catch { /* best effort */ }
      }
      failJson('WRITE_FAILED', `write failed, rolled back ${written.length} file(s): ${(err as Error).message}`);
    }
  }

  process.stdout.write(JSON.stringify({
    ok: true,
    dry_run: dryRun,
    applied: ops.length,
    matched,
    skipped,
    files: perFileEdits,
    diagnostics,
  }, null, pretty ? 2 : 0) + '\n');
}

main();
