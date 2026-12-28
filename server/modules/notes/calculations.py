"""Relations and numeric calculations for database rows."""

import ast
import json
import math
import operator
import re
from functools import lru_cache

COMPUTED = {"formula", "rollup"}
NUMERIC = COMPUTED | {"number", "unique_id"}
AGGREGATES = {"count", "sum", "average", "minimum", "maximum"}
REFERENCE = re.compile(r"\[([^\[\]\n]+)\]")
BINARY = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}
UNARY = {ast.UAdd: operator.pos, ast.USub: operator.neg}


def number(value):
    if type(value) in (int, float):
        try:
            if math.isfinite(value):
                return value
        except OverflowError:
            pass
    return None


@lru_cache(maxsize=256)
def formula(expression: str):
    """Compile a small arithmetic expression. Evaluation uses no Python namespaces."""
    refs = []

    def replace(match):
        refs.append(match[1].strip())
        return f"_p{len(refs) - 1}"

    if len(expression) > 512 or not re.fullmatch(r"(?:\[[^\[\]\n]+\]|[0-9.eE+*/() \t-])+",
                                                 expression):
        raise ValueError("Use numbers, [column names], parentheses and +, -, * or /.")
    tree = ast.parse(REFERENCE.sub(replace, expression), mode="eval").body
    names = {f"_p{i}" for i in range(len(refs))}

    def check(node):
        if isinstance(node, ast.Constant) and number(node.value) is not None:
            return
        if isinstance(node, ast.Name) and node.id in names:
            return
        if isinstance(node, ast.BinOp) and type(node.op) in BINARY:
            check(node.left)
            check(node.right)
            return
        if isinstance(node, ast.UnaryOp) and type(node.op) in UNARY:
            check(node.operand)
            return
        raise ValueError("Use numbers, [column names], parentheses and +, -, * or /.")

    check(tree)
    return tree, refs


def calculate(node, variable):
    if isinstance(node, ast.Constant):
        return node.value
    if isinstance(node, ast.Name):
        return variable(int(node.id[2:]))
    if isinstance(node, ast.UnaryOp):
        return UNARY[type(node.op)](calculate(node.operand, variable))
    return BINARY[type(node.op)](calculate(node.left, variable), calculate(node.right, variable))


class CircularCalculation(Exception):
    """An evaluated property depends on itself through other calculated values."""


class Values:
    """Resolve values against one SQLite snapshot, caching linked pages and their columns."""

    def __init__(self, db, database_id, rows, columns, read_columns):
        self.db, self.read_columns = db, read_columns
        self.rows = {(database_id, r["id"]): r for r in rows}
        self.columns = {database_id: {c["id"]: c for c in columns}}
        self.results = {}
        self.evaluating = set()

    def property(self, database_id, column_id):
        if database_id not in self.columns:
            self.columns[database_id] = {c["id"]: c for c in self.read_columns(database_id)}
        return self.columns[database_id].get(column_id)

    def related(self, row, column):
        target = column["config"].get("database")
        ids = row["props"].get(column["id"], [])
        if not target or not isinstance(ids, list):
            return []
        keys = [(target, i) for i in ids if type(i) is int]
        missing = [i for parent, i in keys if (parent, i) not in self.rows]
        if missing:
            self.rows.update({(target, i): None for i in missing})
            for found in self.db.execute(
                "SELECT id, title, props, serial FROM pages WHERE parent_id = ? AND trash_root IS NULL "
                "AND is_template = 0 AND id IN (SELECT value FROM json_each(?))",
                (target, json.dumps(missing)),
            ):
                self.rows[target, found["id"]] = {**dict(found), "props": json.loads(found["props"])}
        return [linked for key in keys if (linked := self.rows[key]) is not None]

    def display(self, database_id, row, column):
        try:
            return self.value(database_id, row, column)
        except CircularCalculation:
            return None

    def value(self, database_id, row, column):
        kind = column["type"]
        if kind == "unique_id":
            return row["serial"]
        if kind == "number":
            return number(row["props"].get(column["id"]))
        if kind not in COMPUTED:
            return None
        key = row["id"], column["id"]
        if key in self.evaluating or len(self.evaluating) >= 64:
            raise CircularCalculation
        if key not in self.results:
            self.evaluating.add(key)
            try:
                result = self._formula(database_id, row, column) if kind == "formula" else self._rollup(database_id, row, column)
                self.results[key] = number(result)
            finally:
                self.evaluating.remove(key)
        return self.results[key]

    def _formula(self, database_id, row, column):
        config = column["config"]
        if not (expression := config.get("expression")):
            return None

        def variable(index):
            field = self.property(database_id, config["references"][index])
            return self.value(database_id, row, field) if field else None

        try:
            tree, _ = formula(expression)
            return calculate(tree, variable)
        except (ArithmeticError, IndexError, KeyError, TypeError, ValueError):
            return None

    def _rollup(self, database_id, row, column):
        config = column["config"]
        linked = self.property(database_id, config.get("relation"))
        if not linked or linked["type"] != "relation" or not linked["config"].get("database"):
            return None
        rows = self.related(row, linked)
        function = config.get("aggregate", "count")
        if function == "count":
            return len(rows)
        target = linked["config"]["database"]
        field = self.property(target, config.get("property"))
        if not field:
            return None
        values = [v for r in rows if (v := self.value(target, r, field)) is not None]
        if function == "sum":
            return sum(values)
        if not values:
            return None
        return {"average": lambda: sum(values) / len(values), "minimum": lambda: min(values),
                "maximum": lambda: max(values)}[function]()
