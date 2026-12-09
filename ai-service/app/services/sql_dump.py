"""Small MySQL-dump parser/serializer (CREATE TABLE + INSERT ... VALUES). Enough for a capstone.

Supported: quoted strings with escapes, NULL, ints, decimals (kept as raw text), multi-row INSERT, PRIMARY KEY,
FOREIGN KEY ... REFERENCES. Comments (-- and #) are dropped; /*! ... */ conditional comments are kept as-is.
Not supported (raises SQLParseError so data is never silently skipped): INSERT ... SELECT / ON DUPLICATE KEY.
"""
from __future__ import annotations

import copy
import re
from dataclasses import dataclass, field
from typing import Iterator, Optional

import pandas as pd

from app.errors import SQLParseError


class Raw(str):
    """An unquoted SQL token that is kept verbatim (decimals, hex, function calls)."""


@dataclass
class ForeignKey:
    columns: list
    ref_table: str
    ref_columns: list


@dataclass
class Table:
    name: str
    columns: list
    primary_key: list = field(default_factory=list)
    foreign_keys: list = field(default_factory=list)


@dataclass
class InsertStmt:
    table: str
    columns: list
    rows: list
    ignore: bool = False


@dataclass
class Statement:
    kind: str  # create | insert | other
    text: str = ""
    insert: Optional[InsertStmt] = None


@dataclass
class SQLDump:
    statements: list
    tables: dict  # lowercase name -> Table

    def deepcopy(self) -> "SQLDump":
        return copy.deepcopy(self)

    def inserts(self, table: Optional[str] = None) -> Iterator[InsertStmt]:
        for st in self.statements:
            if st.kind == "insert" and (table is None or st.insert.table.lower() == table.lower()):
                yield st.insert

    def dataframe(self, table: str) -> pd.DataFrame:
        t = self.tables[table.lower()]
        recs = []
        for ins in self.inserts(table):
            for row in ins.rows:
                d = {c: None for c in t.columns}
                d.update(dict(zip(ins.columns, row)))
                recs.append(d)
        return pd.DataFrame(recs, columns=t.columns, dtype=object)

    def to_sql(self) -> str:
        out = []
        for st in self.statements:
            out.append(_serialize_insert(st.insert) if st.kind == "insert" else st.text.rstrip().rstrip(";") + ";")
        return "\n".join(out) + "\n"


# ------------------------------------------------------------------ helpers
def _ident(s: str) -> str:
    s = s.strip()
    if len(s) >= 2 and s[0] == s[-1] and s[0] in "`\"":
        s = s[1:-1]
    return s.split(".")[-1].strip("`\"")


def _split_top(s: str, sep: str = ",") -> list:
    """Split on separator outside quotes/parentheses."""
    parts, buf, depth, quote, i = [], [], 0, None, 0
    while i < len(s):
        c = s[i]
        if quote:
            buf.append(c)
            if c == "\\" and quote != "`" and i + 1 < len(s):
                buf.append(s[i + 1]); i += 2; continue
            if c == quote:
                if i + 1 < len(s) and s[i + 1] == quote:
                    buf.append(s[i + 1]); i += 2; continue
                quote = None
        elif c in "'\"`":
            quote = c; buf.append(c)
        elif c == "(":
            depth += 1; buf.append(c)
        elif c == ")":
            depth -= 1; buf.append(c)
        elif c == sep and depth == 0:
            parts.append("".join(buf)); buf = []
        else:
            buf.append(c)
        i += 1
    if "".join(buf).strip():
        parts.append("".join(buf))
    return parts


def split_statements(sql: str) -> list:
    stmts, buf, i, n, quote = [], [], 0, len(sql), None
    while i < n:
        c = sql[i]
        if quote:
            buf.append(c)
            if c == "\\" and quote != "`" and i + 1 < n:
                buf.append(sql[i + 1]); i += 2; continue
            if c == quote:
                if i + 1 < n and sql[i + 1] == quote:
                    buf.append(sql[i + 1]); i += 2; continue
                quote = None
            i += 1
            continue
        if c in "'\"`":
            quote = c; buf.append(c); i += 1; continue
        if sql.startswith("/*!", i):
            end = sql.find("*/", i + 3)
            end = n - 2 if end == -1 else end
            buf.append(sql[i:end + 2]); i = end + 2; continue
        if sql.startswith("/*", i):
            end = sql.find("*/", i + 2)
            i = n if end == -1 else end + 2
            continue
        if (c == "-" and sql.startswith("--", i) and (i + 2 >= n or sql[i + 2] in " \t\r\n")) or c == "#":
            while i < n and sql[i] != "\n":
                i += 1
            continue
        if c == ";":
            s = "".join(buf).strip()
            if s:
                stmts.append(s)
            buf = []; i += 1; continue
        buf.append(c); i += 1
    if quote:
        raise SQLParseError("Unterminated quoted string in SQL dump")
    tail = "".join(buf).strip()
    if tail:
        stmts.append(tail)
    return stmts


_ESC = {"0": "\0", "n": "\n", "r": "\r", "t": "\t", "b": "\b", "Z": "\x1a"}


def _parse_values(body: str) -> list:
    """Parse '(..),(..)' into a list of row lists."""
    rows, i, n = [], 0, len(body)
    while True:
        while i < n and body[i] in " \t\r\n,":
            i += 1
        if i >= n:
            break
        if body[i] != "(":
            raise SQLParseError(f"Unsupported INSERT syntax near: {body[i:i + 30]!r}")
        i += 1
        row = []
        while True:
            while i < n and body[i] in " \t\r\n":
                i += 1
            if i >= n:
                raise SQLParseError("Unterminated row in INSERT")
            m = re.match(r"(?:_[A-Za-z0-9]+|N)(?=')", body[i:])
            if m:
                i += m.end()
            if body[i] in "'\"":
                q, i, chars = body[i], i + 1, []
                while True:
                    if i >= n:
                        raise SQLParseError("Unterminated string in INSERT")
                    ch = body[i]
                    if ch == "\\" and i + 1 < n:
                        nxt = body[i + 1]
                        chars.append(_ESC.get(nxt, nxt)); i += 2; continue
                    if ch == q:
                        if i + 1 < n and body[i + 1] == q:
                            chars.append(q); i += 2; continue
                        i += 1
                        break
                    chars.append(ch); i += 1
                row.append("".join(chars))
            else:
                start, depth, quote = i, 0, None
                while i < n:
                    ch = body[i]
                    if quote:
                        if ch == "\\":
                            i += 1
                        elif ch == quote:
                            quote = None
                    elif ch in "'\"":
                        quote = ch
                    elif ch == "(":
                        depth += 1
                    elif ch == ")":
                        if depth == 0:
                            break
                        depth -= 1
                    elif ch == "," and depth == 0:
                        break
                    i += 1
                tok = body[start:i].strip()
                if tok.upper() == "NULL":
                    row.append(None)
                elif re.fullmatch(r"-?\d+", tok):
                    row.append(int(tok))
                elif tok:
                    row.append(Raw(tok))
                else:
                    raise SQLParseError("Empty value in INSERT")
            while i < n and body[i] in " \t\r\n":
                i += 1
            if i < n and body[i] == ",":
                i += 1
                continue
            if i < n and body[i] == ")":
                i += 1
                break
            raise SQLParseError("Malformed INSERT row")
        rows.append(row)
    return rows


def _sql_str(s: str) -> str:
    s = (s.replace("\\", "\\\\").replace("'", "\\'").replace("\0", "\\0")
         .replace("\n", "\\n").replace("\r", "\\r").replace("\x1a", "\\Z"))
    return f"'{s}'"


def _sql_val(v) -> str:
    if v is None:
        return "NULL"
    if isinstance(v, Raw):
        return str(v)
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, int):
        return str(v)
    return _sql_str(str(v))


def _serialize_insert(ins: InsertStmt) -> str:
    cols = ", ".join(f"`{c}`" for c in ins.columns)
    rows = ",\n".join("(" + ", ".join(_sql_val(v) for v in r) + ")" for r in ins.rows)
    return f"INSERT {'IGNORE ' if ins.ignore else ''}INTO `{ins.table}` ({cols}) VALUES\n{rows};"


_CREATE_RE = re.compile(r"^\s*CREATE\s+(?:TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:`[^`]+`|\w+)(?:\s*\.\s*(?:`[^`]+`|\w+))?)\s*\(",
                        re.I | re.S)
_INSERT_RE = re.compile(r"^\s*INSERT\s+(IGNORE\s+)?INTO\s+((?:`[^`]+`|\w+)(?:\s*\.\s*(?:`[^`]+`|\w+))?)\s*(\(.*?\))?\s*VALUES?\s*(.*)$",
                        re.I | re.S)
_FK_RE = re.compile(r"FOREIGN\s+KEY\s*(?:`?\w+`?\s*)?\((.*?)\)\s*REFERENCES\s+((?:`[^`]+`|\w+)(?:\s*\.\s*(?:`[^`]+`|\w+))?)\s*\((.*?)\)", re.I | re.S)
_PK_RE = re.compile(r"PRIMARY\s+KEY\s*(?:USING\s+\w+\s*)?\((.*?)\)", re.I | re.S)


def _cols(s: str) -> list:
    return [_ident(re.sub(r"\(\d+\)", "", c)) for c in _split_top(s)]


def _parse_create(stmt: str, m: re.Match) -> Table:
    start = m.end() - 1
    depth, quote, end = 0, None, None
    for i in range(start, len(stmt)):
        c = stmt[i]
        if quote:
            if c == quote:
                quote = None
        elif c in "'`\"":
            quote = c
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                end = i
                break
    if end is None:
        raise SQLParseError("Unbalanced parentheses in CREATE TABLE")
    table = Table(name=_ident(m.group(1)), columns=[])
    for d in _split_top(stmt[start + 1:end]):
        d = d.strip()
        up = d.upper()
        fk = _FK_RE.search(d)
        if fk:
            table.foreign_keys.append(ForeignKey(_cols(fk.group(1)), _ident(fk.group(2)), _cols(fk.group(3))))
            continue
        pk = _PK_RE.match(re.sub(r"^CONSTRAINT\s+\S+\s+", "", d, flags=re.I))
        if pk:
            table.primary_key = _cols(pk.group(1))
            continue
        if re.match(r"^(CONSTRAINT|KEY|UNIQUE|INDEX|FULLTEXT|SPATIAL|CHECK|PERIOD)\b", up):
            continue
        cm = re.match(r"^\s*(`[^`]+`|\"[^\"]+\"|\w+)", d)
        if not cm:
            raise SQLParseError(f"Cannot parse column definition: {d[:40]!r}")
        col = _ident(cm.group(1))
        table.columns.append(col)
        if re.search(r"\bPRIMARY\s+KEY\b", up):
            table.primary_key = [col]
        ref = re.search(r"\bREFERENCES\s+((?:`[^`]+`|\w+))\s*\((.*?)\)", d, re.I)
        if ref:
            table.foreign_keys.append(ForeignKey([col], _ident(ref.group(1)), _cols(ref.group(2))))
    return table


def parse_dump(sql: str) -> SQLDump:
    if not isinstance(sql, str) or not sql.strip():
        raise SQLParseError("SQL dump is empty")
    statements, tables = [], {}
    for stmt in split_statements(sql):
        cm = _CREATE_RE.match(stmt)
        if cm:
            t = _parse_create(stmt, cm)
            tables[t.name.lower()] = t
            statements.append(Statement("create", stmt))
            continue
        im = _INSERT_RE.match(stmt)
        if im:
            name = _ident(im.group(2))
            if re.search(r"\bON\s+DUPLICATE\b|^\s*SELECT\b", im.group(4), re.I):
                raise SQLParseError("INSERT ... SELECT / ON DUPLICATE KEY is not supported")
            cols = _cols(im.group(3)[1:-1]) if im.group(3) else None
            if cols is None:
                if name.lower() not in tables:
                    raise SQLParseError(f"INSERT into {name} has no column list and no CREATE TABLE")
                cols = list(tables[name.lower()].columns)
            rows = _parse_values(im.group(4))
            for r in rows:
                if len(r) != len(cols):
                    raise SQLParseError(f"Row has {len(r)} values but {len(cols)} columns in {name}")
            if name.lower() not in tables:
                tables[name.lower()] = Table(name=name, columns=list(cols))
            else:
                known = {c.lower() for c in tables[name.lower()].columns}
                for c in cols:
                    if c.lower() not in known:
                        tables[name.lower()].columns.append(c)
            statements.append(Statement("insert", "", InsertStmt(name, cols, rows, bool(im.group(1)))))
            continue
        if re.match(r"^\s*(INSERT|REPLACE|UPDATE|LOAD\s+DATA)\b", stmt, re.I):
            raise SQLParseError("Unsupported data statement (only plain INSERT ... VALUES is supported); "
                                "refusing to pass unmasked data through")
        statements.append(Statement("other", stmt))
    return SQLDump(statements, tables)
