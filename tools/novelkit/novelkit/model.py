"""Object model wrapping the tds-ast/1 JSON dump.

All model objects are frozen dataclasses (read-only). Every Statement keeps
`raw` (the untouched AST dict) as an escape hatch.
"""

from __future__ import annotations

import fnmatch
import re
from dataclasses import asdict, dataclass
from functools import cached_property
from pathlib import Path
from typing import Any, Iterator, Optional

CONTAINER_GLOBAL = "global"


def _container_name(container: str) -> str:
    """say/statement の所属名。scene:x -> x, fn:x -> fn:x, global -> global。"""
    if container.startswith("scene:"):
        return container[len("scene:"):]
    return container


# ---------------------------------------------------------------------------
# 式まわり
# ---------------------------------------------------------------------------

def iter_exprs(node: Any) -> Iterator[dict]:
    """式 AST を深さ優先で yield する。"""
    if not isinstance(node, dict):
        return
    kind = node.get("kind")
    if kind in ("literal", "float", "variable"):
        yield node
        return
    yield node
    if kind == "index":
        yield from iter_exprs(node.get("target"))
        yield from iter_exprs(node.get("key"))
    elif kind == "binary":
        yield from iter_exprs(node.get("left"))
        yield from iter_exprs(node.get("right"))
    elif kind == "unary":
        yield from iter_exprs(node.get("value"))
    elif kind == "call":
        for arg in node.get("args") or []:
            yield from iter_exprs(arg)
    elif kind == "dict":
        for entry in node.get("entries") or []:
            yield from iter_exprs(entry.get("value"))
    elif kind == "list":
        for item in node.get("items") or []:
            yield from iter_exprs(item)


_INTERP_RE = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\}")


def _string_reads(value: str) -> list[str]:
    """文字列中の {name} / {a.b} 補間から変数名（先頭セグメント）を拾う。"""
    names = []
    for m in _INTERP_RE.finditer(value):
        names.append(m.group(1).split(".")[0])
    return names


def _literal_value(expr: Any) -> Any:
    """literal 式なら Python 値を返す。bigint は int。"""
    if not isinstance(expr, dict) or expr.get("kind") != "literal":
        return None
    v = expr.get("value")
    if isinstance(v, dict) and v.get("$type") == "bigint":
        return int(v["value"])
    return v


def type_str(t: Any) -> str:
    """ValueType を canonical 文字列にする。"""
    if isinstance(t, str):
        return t
    if isinstance(t, dict):
        kind = t.get("kind")
        if kind == "list":
            return f"list[{type_str(t.get('value'))}]"
        if kind == "dict":
            return f"dict[{type_str(t.get('value'))}]"
        if kind == "struct":
            return str(t.get("name"))
    return str(t)


# ---------------------------------------------------------------------------
# 小物
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Pose:
    name: str
    path: str
    y_offset: Optional[int]
    line: Optional[int]


@dataclass(frozen=True)
class JumpSource:
    scene: str
    file: str
    line: int


@dataclass(frozen=True)
class Reference:
    file: str
    line: int
    column: int
    container: str
    access: str  # "read" | "write"


@dataclass(frozen=True)
class Diagnostic:
    severity: str
    code: str
    message: str
    file: str
    line: int
    column: int


@dataclass(frozen=True)
class Asset:
    kind: str
    name: str
    path: str
    volume: Optional[float]
    file: str
    line: int


@dataclass(frozen=True)
class StructDef:
    name: str
    fields: dict
    file: str
    line: int


@dataclass(frozen=True)
class Include:
    path: str
    alias: str
    file: str
    line: int


# ---------------------------------------------------------------------------
# Statement / SayLine
# ---------------------------------------------------------------------------

class Statement:
    """1つの文。say コマンドは kind='say' として見える。

    frozen にせず軽量ラッパにしている（子要素を遅延生成するため）。
    """

    __slots__ = ("raw", "file", "container", "_owner")

    def __init__(self, raw: dict, file: str, container: str, owner: Any = None):
        self.raw = raw
        self.file = file
        self.container = container
        self._owner = owner

    # --- 基本 ---------------------------------------------------------------
    @property
    def kind(self) -> str:
        k = self.raw.get("kind")
        if k == "command" and self.raw.get("name") == "say":
            return "say"
        return str(k)

    @property
    def line(self) -> int:
        return int(self.raw.get("line") or 1)

    @property
    def column(self) -> int:
        return int(self.raw.get("column") or 1)

    @property
    def end_line(self) -> Optional[int]:
        v = self.raw.get("endLine")
        return int(v) if v else None

    @property
    def end_column(self) -> Optional[int]:
        v = self.raw.get("endColumn")
        return int(v) if v else None

    @property
    def scene(self) -> str:
        """所属コンテナ名。scene 内ならシーン名、fn 内なら 'fn:<name>'、それ以外 'global'。"""
        return _container_name(self.container)

    @property
    def name(self) -> Optional[str]:
        k = self.raw.get("kind")
        if k == "command":
            return self.raw.get("name")
        if k in ("declare", "call", "for", "forEach"):
            return self.raw.get("name")
        if k == "goto":
            return self.raw.get("scene")
        return None

    # --- say 専用 -------------------------------------------------------------
    @property
    def _say_args(self) -> list:
        return self.raw.get("args") or []

    @property
    def speaker(self) -> Optional[str]:
        if self.kind != "say":
            return None
        args = self._say_args
        if args and args[0].get("kind") == "literal":
            v = _literal_value(args[0])
            return str(v) if v is not None else None
        return None

    @property
    def is_narration(self) -> bool:
        return self.speaker in ("narrator", "none")

    @property
    def text(self) -> Optional[str]:
        """本文が文字列リテラルならその値。式なら None。"""
        if self.kind != "say":
            return None
        args = self._say_args
        if len(args) < 2:
            return None
        v = _literal_value(args[1])
        return v if isinstance(v, str) else None

    @property
    def text_expr(self) -> Optional[dict]:
        """本文がリテラル文字列でない場合の生 AST。"""
        if self.kind != "say":
            return None
        args = self._say_args
        if len(args) < 2:
            return None
        return None if self.text is not None else args[1]

    @property
    def options(self):
        """say: {name: 式AST}。choice: list[{label, body}]。それ以外 None。"""
        if self.kind == "say":
            args = self._say_args
            opts = {}
            i = 2
            while i + 1 < len(args):
                name = _literal_value(args[i])
                if isinstance(name, str):
                    opts[name] = args[i + 1]
                i += 2
            return opts
        if self.kind == "choice":
            return [
                ChoiceOption(o.get("label"), self._wrap_list(o.get("body")))
                for o in (self.raw.get("options") or [])
            ]
        return None

    # --- set/unset ------------------------------------------------------------
    @property
    def target(self):
        if self.kind in ("set", "unset"):
            return self.raw.get("target")
        return None

    @property
    def value(self):
        if self.kind == "set":
            return self.raw.get("value")
        return None

    # --- 制御文 ----------------------------------------------------------------
    def _wrap(self, raw: Optional[dict]) -> Optional["Statement"]:
        if raw is None:
            return None
        return Statement(raw, self.file, self.container, self._owner)

    def _wrap_list(self, raws: Optional[list]) -> list["Statement"]:
        return [Statement(r, self.file, self.container, self._owner) for r in (raws or [])]

    @property
    def body(self) -> list["Statement"]:
        """if/for/forEach/while/parallel の本体。"""
        k = self.kind
        if k in ("if", "for", "forEach", "while", "parallel"):
            return self._wrap_list(self.raw.get("body"))
        return []

    @property
    def otherwise(self) -> list["Statement"]:
        if self.kind == "if":
            return self._wrap_list(self.raw.get("otherwise"))
        return []

    @property
    def else_if(self) -> list[dict]:
        """if の elif 一覧。各要素 {condition, body: list[Statement]}。"""
        if self.kind != "if":
            return []
        out = []
        for branch in self.raw.get("elseIf") or []:
            out.append({
                "condition": branch.get("condition"),
                "body": self._wrap_list(branch.get("body")),
            })
        return out

    # --- 走査 ------------------------------------------------------------------
    def to_dict(self) -> dict:
        """JSON 化用の dict。raw に AST 全体を含む。"""
        return {
            "kind": self.kind,
            "line": self.line,
            "column": self.column,
            "end_line": self.end_line,
            "end_column": self.end_column,
            "file": self.file,
            "container": self.container,
            "scene": self.scene,
            "name": self.name,
            "speaker": self.speaker,
            "text": self.text,
            "is_narration": self.is_narration,
            "raw": self.raw,
        }

    def iter_all(self) -> Iterator["Statement"]:
        """自分自身と全子孫を yield する。"""
        yield self
        for child in self._children():
            yield from child.iter_all()

    def _children(self) -> Iterator["Statement"]:
        k = self.kind
        if k in ("if", "for", "forEach", "while", "parallel"):
            yield from self.body
            if k == "if":
                for branch in self.else_if:
                    yield from branch["body"]
                yield from self.otherwise
        elif k == "choice":
            for opt in self.options or []:
                yield from opt.body


@dataclass(frozen=True)
class ChoiceOption:
    label: Any
    body: list


# ---------------------------------------------------------------------------
# Scene / Character / FunctionDef / Variable / File
# ---------------------------------------------------------------------------

class Scene:
    __slots__ = ("_name", "_file", "_raw", "_project", "__dict__")

    def __init__(self, raw: dict, file: str, project: Any):
        self._name = raw.get("name", "")
        self._file = file
        self._raw = raw
        self._project = project

    @property
    def name(self) -> str:
        return self._name

    @property
    def file(self) -> str:
        return self._file

    @property
    def line(self) -> int:
        return int(self._raw.get("line") or 1)

    @property
    def end_line(self) -> Optional[int]:
        v = self._raw.get("endLine")
        return int(v) if v else None

    @property
    def container(self) -> str:
        return f"scene:{self._name}"

    @cached_property
    def statements(self) -> list[Statement]:
        return [
            Statement(s, self._file, self.container)
            for s in (self._raw.get("body") or [])
        ]

    @cached_property
    def lines(self) -> list[Statement]:
        return [s for s in self._iter_statements() if s.kind == "say"]

    @cached_property
    def gotos(self) -> list[str]:
        return [s.name for s in self._iter_statements() if s.kind == "goto" and s.name]

    @cached_property
    def labels(self) -> list[JumpSource]:
        if self._project is None:
            return []
        return self._project._incoming_gotos.get(self._name, [])

    @cached_property
    def includes(self) -> list[Include]:
        return [i for i in self._project.includes if i.file == self._file] if self._project else []

    def _iter_statements(self) -> Iterator[Statement]:
        for st in self.statements:
            yield from st.iter_all()

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "file": self.file,
            "line": self.line,
            "end_line": self.end_line,
            "container": self.container,
            "gotos": self.gotos,
            "labels": [asdict(j) for j in self.labels],
            "includes": [asdict(i) for i in self.includes],
        }


@dataclass(frozen=True)
class Character:
    name: str
    file: str
    line: int
    properties: dict
    poses: tuple


@dataclass(frozen=True)
class FunctionDef:
    name: str
    return_type: str
    params: tuple  # (name, type_str)
    file: str
    line: int
    body: tuple    # Statement
    container: str = ""


@dataclass(frozen=True)
class Variable:
    name: str
    type: str
    const: bool
    is_global: bool
    container: str
    file: str
    line: int
    column: int
    references: tuple = ()
    uses: int = 0


@dataclass(frozen=True)
class File:
    path: str
    content: str
    ast: Optional[dict]
    error: Optional[dict]
    includes: tuple = ()


# ---------------------------------------------------------------------------
# Project
# ---------------------------------------------------------------------------

_SEARCH_KINDS = {
    "say", "scene", "character", "asset", "variable", "function",
    "struct", "include", "diagnostic",
}


class Project:
    def __init__(self, dump: dict, root: Path, abs_paths: dict[str, Path],
                 node: str, check: bool):
        self._dump = dump
        self.root = root
        self._abs_paths = abs_paths
        self._node = node
        self._check = check
        self._fingerprint = {
            p: self._stat(p) for p in abs_paths.values()
        }

        files: list[File] = []
        self._includes: list[Include] = []
        for f in dump.get("files") or []:
            rel = f["path"]
            script = f.get("script") or {}
            incs = tuple(
                Include(
                    path=i.get("path", ""),
                    alias=i.get("alias", ""),
                    file=rel,
                    line=int(i.get("line") or 1),
                )
                for i in (script.get("includes") or [])
            )
            files.append(File(
                path=rel,
                content=f.get("content", ""),
                ast=script or None,
                error=f.get("error"),
                includes=incs,
            ))
            self._includes.extend(incs)
        self.files = files

        self._scenes: list[Scene] = []
        self._characters: list[Character] = []
        self._structs: list[StructDef] = []
        self._functions: list[FunctionDef] = []
        self._assets: list[Asset] = []
        self._globals_statements: list[Statement] = []
        self._file_statements: dict[str, list[Statement]] = {}

        for f in files:
            if not f.ast:
                continue
            script = f.ast
            for s in script.get("scenes") or []:
                self._scenes.append(Scene(s, f.path, self))
            for c in script.get("characters") or []:
                props = {}
                for p in c.get("properties") or []:
                    props[p.get("name")] = _literal_value(p.get("value"))
                poses = tuple(
                    Pose(
                        name=p.get("name", ""),
                        path=p.get("path", ""),
                        y_offset=p.get("yOffset"),
                        line=p.get("line"),
                    )
                    for p in (c.get("poses") or [])
                )
                self._characters.append(Character(
                    name=c.get("name", ""),
                    file=f.path,
                    line=int(c.get("line") or 1),
                    properties=props,
                    poses=poses,
                ))
            for s in script.get("structs") or []:
                self._structs.append(StructDef(
                    name=s.get("name", ""),
                    fields=s.get("fields") or {},
                    file=f.path,
                    line=int(s.get("line") or 1),
                ))
            for fn in script.get("functions") or []:
                params = tuple(
                    (p.get("name", ""), type_str(p.get("type")))
                    for p in (fn.get("params") or [])
                )
                container = f"fn:{fn.get('name', '')}"
                body = tuple(
                    Statement(st, f.path, container)
                    for st in (fn.get("body") or [])
                )
                self._functions.append(FunctionDef(
                    name=fn.get("name", ""),
                    return_type=type_str(fn.get("returnType")),
                    params=params,
                    file=f.path,
                    line=int(fn.get("line") or 1),
                    body=body,
                    container=container,
                ))
            for a in script.get("assets") or []:
                self._assets.append(Asset(
                    kind=a.get("type", ""),
                    name=a.get("name", ""),
                    path=a.get("path", ""),
                    volume=a.get("volume"),
                    file=f.path,
                    line=int(a.get("line") or 1),
                ))
            # parser は globals と body に同一配列を入れるため globals を優先
            top_src = script.get("globals") or script.get("body") or []
            top = list(top_src)
            self._file_statements[f.path] = [
                Statement(s, f.path, CONTAINER_GLOBAL) for s in top
            ]
            self._globals_statements.extend(self._file_statements[f.path])

        self._variables = self._collect_variables()
        self._incoming_gotos = self._collect_incoming_gotos()
        self.diagnostics = tuple(
            Diagnostic(
                severity=d.get("severity", "error"),
                code=d.get("code", ""),
                message=d.get("message", ""),
                file=d.get("file", ""),
                line=int(d.get("line") or 1),
                column=int(d.get("column") or 1),
            )
            for d in (dump.get("diagnostics") or [])
        )
        # ファイル単位のパースエラーも診断に載せる
        for f in files:
            if f.error:
                self.diagnostics += (Diagnostic(
                    severity="error",
                    code="parse",
                    message=f.error.get("message", "parse error"),
                    file=f.path,
                    line=int(f.error.get("line") or 1),
                    column=int(f.error.get("column") or 1),
                ),)

    # ------------------------------------------------------------------
    # 収集
    # ------------------------------------------------------------------
    def _stat(self, p: Path) -> Optional[tuple]:
        try:
            st = p.stat()
            return (st.st_mtime_ns, st.st_size)
        except OSError:
            return None

    def _all_statement_lists(self) -> Iterator[list[Statement]]:
        for scene in self._scenes:
            yield scene.statements
        for fn in self._functions:
            yield list(fn.body)
        yield self._globals_statements

    def _iter_all_statements(self) -> Iterator[Statement]:
        for stmts in self._all_statement_lists():
            for st in stmts:
                yield from st.iter_all()

    def _collect_variables(self) -> list[Variable]:
        decls: list[tuple[Statement, str]] = []

        def scan(stmts: list[Statement], container: str):
            for st in stmts:
                for node in st.iter_all():
                    if node.kind == "declare":
                        decls.append((node, container))

        for scene in self._scenes:
            scan(scene.statements, scene.container)
        for fn in self._functions:
            scan(list(fn.body), fn.container)
        scan(self._globals_statements, CONTAINER_GLOBAL)

        # 参照収集: 変数読み書き + 文字列補間
        refs_by_name: dict[str, list[Reference]] = {}

        def add_ref(name: str, st: Statement, access: str):
            refs_by_name.setdefault(name, []).append(Reference(
                file=st.file,
                line=st.line,
                column=st.column,
                container=st.container,
                access=access,
            ))

        for st in self._iter_all_statements():
            # 書き込み対象（set/unset の先頭変数）と index 代入先の読み
            if st.kind in ("set", "unset") and isinstance(st.target, dict):
                tgt = st.target
                if tgt.get("kind") == "variable":
                    add_ref(tgt.get("name", ""), st, "write")
                elif tgt.get("kind") == "index":
                    for ex in iter_exprs(tgt):
                        if ex.get("kind") == "variable":
                            add_ref(ex.get("name", ""), st, "read")
            # 式中の変数参照
            exprs: list[Any] = []
            raw = st.raw
            for key in ("value", "initial", "iterable", "start", "stop", "step"):
                if isinstance(raw.get(key), dict):
                    exprs.append(raw[key])
            if st.kind == "command":
                exprs.extend(raw.get("args") or [])
            if st.kind == "call":
                exprs.extend(raw.get("args") or [])
            if st.kind == "declare" and isinstance(raw.get("initial"), dict):
                pass  # initial は上で収集済み
            if st.kind == "if":
                for br in [raw.get("condition")] + [b.get("condition") for b in raw.get("elseIf") or []]:
                    e = (br or {}).get("expression")
                    if isinstance(e, dict):
                        exprs.append(e)
            if st.kind in ("for", "forEach", "while"):
                cond = raw.get("condition")
                if isinstance(cond, dict):
                    e = cond.get("expression")
                    if isinstance(e, dict):
                        exprs.append(e)
            if st.kind == "choice":
                if isinstance(raw.get("prompt"), dict):
                    exprs.append(raw["prompt"])
                for opt in raw.get("options") or []:
                    if isinstance(opt.get("label"), dict):
                        exprs.append(opt["label"])
            if st.kind == "return" and isinstance(raw.get("value"), dict):
                exprs.append(raw["value"])
            for expr in exprs:
                for ex in iter_exprs(expr):
                    if ex.get("kind") == "variable":
                        add_ref(ex.get("name", ""), st, "read")
                    elif ex.get("kind") == "literal" and isinstance(ex.get("value"), str):
                        for nm in _string_reads(ex["value"]):
                            add_ref(nm, st, "read")

        variables: list[Variable] = []
        for st, container in decls:
            raw = st.raw
            name = raw.get("name", "")
            t = type_str(raw.get("type"))
            is_global = container == CONTAINER_GLOBAL or bool(raw.get("global"))
            # 参照マッチ: 同名かつ (同コンテナ or 変数がグローバル)
            matched = [
                r for r in refs_by_name.get(name, [])
                if r.container == container or is_global
            ]
            variables.append(Variable(
                name=name,
                type=t,
                const=bool(raw.get("constant")),
                is_global=is_global,
                container=container,
                file=st.file,
                line=st.line,
                column=st.column,
                references=tuple(matched),
                uses=len(matched),
            ))
        return variables

    def _collect_incoming_gotos(self) -> dict[str, list[JumpSource]]:
        incoming: dict[str, list[JumpSource]] = {}
        for st in self._iter_all_statements():
            if st.kind != "goto" or not st.name:
                continue
            target = st.name
            if target.endswith(".tds") or "/" in target:
                continue  # 外部ファイル goto はシーン名とみなさない
            incoming.setdefault(target, []).append(JumpSource(
                scene=_container_name(st.container),
                file=st.file,
                line=st.line,
            ))
        return incoming

    # ------------------------------------------------------------------
    # 公開コレクション
    # ------------------------------------------------------------------
    @property
    def scenes(self) -> list[Scene]:
        return self._scenes

    @property
    def characters(self) -> list[Character]:
        return self._characters

    @property
    def structs(self) -> list[StructDef]:
        return self._structs

    @property
    def functions(self) -> list[FunctionDef]:
        return self._functions

    @property
    def assets(self) -> list[Asset]:
        return self._assets

    @property
    def variables(self) -> list[Variable]:
        return self._variables

    @property
    def includes(self) -> list[Include]:
        return self._includes

    @property
    def globals(self) -> list[Statement]:
        return self._globals_statements

    # ------------------------------------------------------------------
    # 検索・参照
    # ------------------------------------------------------------------
    def find_scene(self, name: str) -> Optional[Scene]:
        for s in self._scenes:
            if s.name == name:
                return s
        return None

    def find_character(self, name: str) -> Optional[Character]:
        for c in self._characters:
            if c.name == name:
                return c
        return None

    def find_asset(self, name: str) -> Optional[Asset]:
        for a in self._assets:
            if a.name == name:
                return a
        return None

    def find_variable(self, name: str) -> Optional[Variable]:
        for v in self._variables:
            if v.name == name and v.container == CONTAINER_GLOBAL:
                return v
        for v in self._variables:
            if v.name == name:
                return v
        return None

    def find_function(self, name: str) -> Optional[FunctionDef]:
        for f in self._functions:
            if f.name == name:
                return f
        return None

    def find_struct(self, name: str) -> Optional[StructDef]:
        for s in self._structs:
            if s.name == name:
                return s
        return None

    def lines(self) -> Iterator[Statement]:
        """全 say 文を scenes → functions → globals の順で yield。"""
        for scene in self._scenes:
            yield from scene.lines
        for fn in self._functions:
            for st in fn.body:
                for node in st.iter_all():
                    if node.kind == "say":
                        yield node
        for st in self._globals_statements:
            for node in st.iter_all():
                if node.kind == "say":
                    yield node

    def source(self, path: str) -> str:
        for f in self.files:
            if f.path == path:
                return f.content
        raise KeyError(f"file not found: {path}")

    def is_stale(self) -> bool:
        for p, old in self._fingerprint.items():
            if self._stat(p) != old:
                return True
        return False

    def reload(self, check: Optional[bool] = None) -> "Project":
        from .loader import load_path
        return load_path(
            self.root, node=self._node,
            check=self._check if check is None else check,
        )

    def apply(self, ops: list, *, dry_run: bool = False) -> dict:
        """Apply edit ops atomically (validated by the Node parser/checker).

        ops: [{"op": "replace_lines", ...} | {"op": "rename", ...}]
        Returns the tds-apply JSON result dict.
        成功時（dry_run でない）はこの Project を自動リロードする。
        """
        from .apply import apply_ops
        result = apply_ops(self.root, ops, dry_run=dry_run)
        if result.get("ok") and not dry_run:
            self._refresh()
        return result

    def _refresh(self) -> None:
        """Reload project state in place (after external file changes)."""
        from .loader import load_path
        new = load_path(self.root, node=self._node, check=self._check)
        self.__dict__.update(new.__dict__)

    # -- convenience helpers (thin wrappers over apply) --

    def _apply1(self, op: dict, *, dry_run: bool = False) -> dict:
        return self.apply([op], dry_run=dry_run)

    def rename(self, kind: str, name: str, to: str, *, file: str | None = None,
               container: str | None = None, dry_run: bool = False) -> dict:
        """Rename identifier across the project.
        kind: variable|scene|function|character|asset|struct|include"""
        op: dict = {"op": "rename", "kind": kind, "name": name, "to": to}
        if file: op["file"] = file
        if container: op["container"] = container
        return self._apply1(op, dry_run=dry_run)

    def replace_lines(self, file: str, start_line: int, end_line: int,
                      text: str, *, dry_run: bool = False) -> dict:
        return self._apply1({"op": "replace_lines", "file": file,
                             "start_line": start_line, "end_line": end_line,
                             "text": text}, dry_run=dry_run)

    def replace_say_text(self, find: str, replace: str, *, speaker: str | None = None,
                         scene: str | None = None, file: str | None = None,
                         contains: str | None = None, whole: bool = False,
                         dry_run: bool = False) -> dict:
        op: dict = {"op": "replace_text", "kind": "say", "replace": replace}
        if whole: op["whole"] = True
        else: op["find"] = find
        for k, v in (("speaker", speaker), ("scene", scene), ("file", file), ("contains", contains)):
            if v is not None: op[k] = v
        return self._apply1(op, dry_run=dry_run)

    def insert_say(self, scene: str, text: str, *, speaker: str = "narrator",
                   file: str | None = None, at: str | None = None,
                   after_line: int | None = None,
                   options: dict | None = None, dry_run: bool = False) -> dict:
        op: dict = {"op": "insert_say", "scene": scene, "text": text}
        if speaker != "narrator": op["speaker"] = speaker
        if file: op["file"] = file
        if at: op["at"] = at
        if after_line is not None: op["after_line"] = after_line
        if options: op["options"] = options
        return self._apply1(op, dry_run=dry_run)

    def delete_say(self, *, speaker: str | None = None, scene: str | None = None,
                   file: str | None = None, contains: str | None = None,
                   dry_run: bool = False) -> dict:
        op: dict = {"op": "delete_say"}
        for k, v in (("speaker", speaker), ("scene", scene), ("file", file), ("contains", contains)):
            if v is not None: op[k] = v
        return self._apply1(op, dry_run=dry_run)

    def set_goto(self, to: str, *, scene: str | None = None, file: str | None = None,
                 **kwargs) -> dict:
        """Redirect goto targets. `from` may be passed via kwargs."""
        op: dict = {"op": "set_goto", "to": to}
        for k, v in (("scene", scene), ("file", file)):
            if v is not None: op[k] = v
        op.update(kwargs)
        return self._apply1(op)

    # ------------------------------------------------------------------
    # search
    # ------------------------------------------------------------------
    def search(self, kind: str, **filters) -> list:
        if kind not in _SEARCH_KINDS:
            raise ValueError(
                f"unknown kind: {kind!r} (expected one of {sorted(_SEARCH_KINDS)})"
            )
        items: list = []
        if kind == "say":
            items = list(self.lines())
        elif kind == "scene":
            items = list(self._scenes)
        elif kind == "character":
            items = list(self._characters)
        elif kind == "asset":
            items = list(self._assets)
        elif kind == "variable":
            items = list(self._variables)
        elif kind == "function":
            items = list(self._functions)
        elif kind == "struct":
            items = list(self._structs)
        elif kind == "include":
            items = list(self._includes)
        elif kind == "diagnostic":
            items = list(self.diagnostics)

        parsed = []
        for key, val in filters.items():
            if key.endswith("__contains"):
                parsed.append((key[: -len("__contains")], "contains", val))
            else:
                parsed.append((key, "eq", val))

        out = []
        for item in items:
            if self._match(item, parsed):
                out.append(item)
        return out

    @staticmethod
    def _match(item: Any, filters: list) -> bool:
        for field_name, op, expected in filters:
            if field_name == "file":
                actual = getattr(item, "file", "") or ""
                if op == "contains":
                    if expected not in actual:
                        return False
                elif not fnmatch.fnmatch(actual, str(expected)):
                    return False
                continue
            try:
                actual = getattr(item, field_name)
            except AttributeError:
                raise ValueError(f"unknown filter field: {field_name!r}")
            if op == "contains":
                if expected not in str(actual):
                    return False
            else:
                if actual != expected:
                    return False
        return True
