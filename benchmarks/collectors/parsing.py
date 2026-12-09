"""HTML, Markdown, Next.js flight-sheet, and plain-text benchmark score parsers."""

from __future__ import annotations

import json
import re
import unicodedata
from html.parser import HTMLParser
from typing import Any

from .discovery import DISCOVERED_CANONICAL_ROW_LABELS


class _VisibleTextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.tokens: list[str] = []

    def handle_data(self, data: str) -> None:
        text = re.sub(r"\s+", " ", data).strip()
        if text:
            self.tokens.append(text)


class _HTMLTableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.tables: list[list[list[str]]] = []
        self._table_depth = 0
        self._current_table: list[list[str]] | None = None
        self._current_row: list[str] | None = None
        self._current_cell: list[str] | None = None
        self._current_column = 0
        self._current_colspan = 1
        self._current_rowspan = 1
        self._rowspans: dict[int, tuple[int, str]] = {}

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if tag == "table":
            if self._table_depth == 0:
                self._current_table = []
                self._rowspans = {}
            self._table_depth += 1
        elif self._table_depth and tag == "tr":
            self._current_row = []
            self._current_column = 0
        elif self._table_depth and tag in {"td", "th"}:
            self._append_pending_rowspans()
            self._current_cell = []
            attributes = {name.lower(): value for name, value in attrs}
            self._current_colspan = _positive_int(attributes.get("colspan"))
            self._current_rowspan = _positive_int(attributes.get("rowspan"))

    def handle_data(self, data: str) -> None:
        if self._current_cell is not None:
            self._current_cell.append(data)

    def handle_entityref(self, name: str) -> None:
        if self._current_cell is not None:
            self._current_cell.append(f"&{name};")

    def handle_charref(self, name: str) -> None:
        if self._current_cell is not None:
            self._current_cell.append(f"&#{name};")

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in {"td", "th"} and self._current_cell is not None and self._current_row is not None:
            value = clean_markdown_cell(" ".join(self._current_cell))
            for offset in range(self._current_colspan):
                column = self._current_column + offset
                spanned_value = value if offset == 0 else ""
                self._current_row.append(spanned_value)
                if self._current_rowspan > 1:
                    self._rowspans[column] = (self._current_rowspan - 1, spanned_value)
            self._current_column += self._current_colspan
            self._current_cell = None
        elif tag == "tr" and self._current_row is not None and self._current_table is not None:
            self._append_pending_rowspans()
            if any(cell for cell in self._current_row):
                self._current_table.append(self._current_row)
            self._current_row = None
        elif tag == "table" and self._table_depth:
            self._table_depth -= 1
            if self._table_depth == 0 and self._current_table:
                self.tables.append(self._current_table)
                self._current_table = None
                self._rowspans = {}

    def _append_pending_rowspans(self) -> None:
        if self._current_row is None:
            return
        while self._current_column in self._rowspans:
            remaining, value = self._rowspans[self._current_column]
            self._current_row.append(value)
            if remaining <= 1:
                del self._rowspans[self._current_column]
            else:
                self._rowspans[self._current_column] = (remaining - 1, value)
            self._current_column += 1


def _positive_int(value: str | None) -> int:
    try:
        return max(1, int(value or 1))
    except ValueError:
        return 1


def visible_text_tokens(html: str) -> list[str]:
    parser = _VisibleTextParser()
    parser.feed(html)
    return parser.tokens


def parse_openai_scores(
    html: str,
    benchmarks: list[dict[str, Any]],
    openai_model_columns: list[str],
) -> dict[str, list[float | None]]:
    tokens = visible_text_tokens(html)
    try:
        start = tokens.index("Evaluations")
        tokens = tokens[start:]
    except ValueError:
        pass

    scores: dict[str, list[float | None]] = {}
    for benchmark in benchmarks:
        label = benchmark.get("openaiLabel")
        if not label:
            continue
        index = find_label_index(tokens, label)
        if index is None:
            continue
        values = next_percent_values(tokens[index + 1 :], len(openai_model_columns))
        if len(values) == len(openai_model_columns):
            scores[benchmark["id"]] = values
    return scores


def merge_result_rows(
    seed_rows: list[dict[str, Any]],
    parsed_rows: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    merged = {
        (row.get("sourceId"), row.get("model"), row.get("benchmarkId")): row
        for row in seed_rows
    }
    for row in parsed_rows:
        merged[(row.get("sourceId"), row.get("model"), row.get("benchmarkId"))] = row
    return list(merged.values())


def build_result_row(
    spec: dict[str, Any],
    model_name: str,
    benchmark_id: str,
    value: Any,
    *,
    benchmarks_by_id: dict[str, dict[str, Any]],
    model_aliases: dict[str, list[str]],
) -> dict[str, Any]:
    benchmark = benchmarks_by_id.get(benchmark_id, {})
    model_override = spec.get("modelResultOverrides", {}).get(model_name, {})
    override = spec.get("resultOverrides", {}).get(benchmark_id, {})
    effective_model_name = str(
        override.get("model") or model_override.get("model") or model_name
    )
    aliases = override.get("modelAliases")
    if aliases is None:
        aliases = model_override.get("modelAliases")
    if aliases is None:
        aliases = model_aliases.get(effective_model_name, [effective_model_name])
    row = {
        "benchmarkId": benchmark_id,
        "benchmarkLabel": benchmark.get("label") or benchmark_id,
        "model": effective_model_name,
        "modelAliases": list(aliases),
        "value": value,
        "unit": benchmark.get("unit") or "%",
        "sourceId": spec["id"],
        "sourceUrl": spec["url"],
        "sourceLabel": spec["label"],
    }
    for key in (
        "variantScoped",
        "modelScoreEligible",
        "evidenceEligible",
        "systemScore",
        "effort",
        "configurationNote",
        "configurationConfidence",
        "composite",
        "compositeModelResult",
        "fallbackConfigured",
        "fallbackObserved",
        "fallbackRate",
        "productEvidenceEligible",
        "pureModelEligible",
    ):
        if key in override:
            row[key] = override[key]
        elif key in model_override:
            row[key] = model_override[key]
        elif key in spec:
            row[key] = spec[key]
    score_selection = spec.get("scoreSelections", {}).get(benchmark_id)
    if score_selection:
        row["scoreSelection"] = score_selection
    return row


def parse_markdown_source_scores(
    text: str,
    spec: dict[str, Any],
    *,
    benchmarks_by_id: dict[str, dict[str, Any]],
    model_aliases: dict[str, list[str]],
) -> list[dict[str, Any]]:
    if spec.get("parser") == "grok-4-7-release":
        return parse_grok47_release_scores(
            text, spec, benchmarks_by_id=benchmarks_by_id, model_aliases=model_aliases
        )
    column_model_by_key = {
        normalize_label(column): model
        for column, model in spec.get("columns", {}).items()
    }
    benchmark_by_key = {
        normalize_label(label): benchmark_id
        for label, benchmark_id in spec.get("rowLabels", {}).items()
    }
    if spec.get("exactBenchmarkLabelsOnly"):
        benchmark_by_key.update(
            {
                normalize_label(label): benchmark_id
                for label, benchmark_id in DISCOVERED_CANONICAL_ROW_LABELS.items()
            }
        )
    results: list[dict[str, Any]] = []
    for table in html_tables(text) + markdown_tables(text) + embedded_sheet_tables(text):
        if not table:
            continue
        header_index = int(spec.get("headerRowIndex", 0))
        if header_index < 0 or header_index >= len(table):
            continue
        header = table[header_index]
        column_indexes = {
            index: column_model_by_key[normalize_label(cell)]
            for index, cell in enumerate(header)
            if normalize_label(cell) in column_model_by_key
        }
        if not column_indexes:
            continue
        for row in table[header_index + 1 :]:
            if not row:
                continue
            benchmark_id = benchmark_id_from_row(
                row,
                benchmark_by_key,
                allow_fuzzy=not bool(spec.get("exactBenchmarkLabelsOnly")),
                allow_attached_footnote=bool(spec.get("allowAttachedFootnoteLabels")),
            )
            if not benchmark_id:
                continue
            for index, model_name in column_indexes.items():
                if index >= len(row):
                    continue
                composite_rows = spec.get("compositeRows", {}).get(benchmark_id, [])
                if composite_rows:
                    values = numeric_cell_values(row[index])
                    expected_components = 1 + max(
                        int(component_spec.get("component", 0))
                        for component_spec in composite_rows
                    )
                    if len(values) != expected_components:
                        continue
                    for component_spec in composite_rows:
                        component = int(component_spec.get("component", 0))
                        target_benchmark_id = str(
                            component_spec.get("benchmarkId") or benchmark_id
                        )
                        if component < 0 or component >= len(values):
                            continue
                        result = build_result_row(
                            spec,
                            model_name,
                            target_benchmark_id,
                            values[component],
                            benchmarks_by_id=benchmarks_by_id,
                            model_aliases=model_aliases,
                        )
                        selection = spec.get("scoreSelections", {}).get(
                            target_benchmark_id
                        )
                        if selection:
                            result["scoreSelection"] = selection
                        results.append(result)
                    continue
                value = numeric_cell(row[index])
                if value is None:
                    continue
                results.append(
                    build_result_row(
                        spec,
                        model_name,
                        benchmark_id,
                        value,
                        benchmarks_by_id=benchmarks_by_id,
                        model_aliases=model_aliases,
                    )
                )
    if not results and spec.get("textColumns"):
        results.extend(
            parse_plain_text_source_scores(
                text, spec, benchmarks_by_id=benchmarks_by_id, model_aliases=model_aliases
            )
        )
    return dedupe_result_rows(results)


def parse_grok47_release_scores(
    text: str,
    spec: dict[str, Any],
    *,
    benchmarks_by_id: dict[str, dict[str, Any]],
    model_aliases: dict[str, list[str]],
) -> list[dict[str, Any]]:
    """Read the release's div-based table, checking column order and effort note."""

    tokens = visible_text_tokens(text)
    start = tokens.index("Model Improvements")
    header = ["Grok 4.7", "xHigh", "Grok 4.6", "High", "GPT-5.6 Sol", "Max", "Fable 5.1", "Max"]
    header_start = next(
        (i for i in range(start, len(tokens)) if tokens[i : i + len(header)] == header),
        None,
    )
    if header_start is None or "* high effort" not in tokens[header_start:]:
        raise ValueError("Grok 4.7 table columns or effort footnote changed; review required")
    end = tokens.index("* high effort", header_start)
    table = tokens[header_start + len(header) : end]
    rows = []
    for label, benchmark_id in spec["rowLabels"].items():
        if table.count(label) != 1:
            raise ValueError(f"Grok 4.7 missing/duplicate row: {label}")
        index = table.index(label)
        cells = table[index + 1 : index + 5]
        if len(cells) != 4 or not all(
            re.fullmatch(r"[\d,]+(?:\.\d+)?%?\*?", cell) for cell in cells
        ):
            raise ValueError(f"Grok 4.7 malformed row: {label}")
        if ("*" in cells[0]) != (benchmark_id == "deepswe-v1-1"):
            raise ValueError("Grok 4.7 row effort marker changed; review required")
        rows.append(
            build_result_row(
                spec,
                "Grok 4.7 (xhigh)",
                benchmark_id,
                numeric_cell(cells[0]),
                benchmarks_by_id=benchmarks_by_id,
                model_aliases=model_aliases,
            )
        )
    chart_start = tokens.index("GDPval", end)
    chart_end = tokens.index("Safety & Cybersecurity", chart_start)
    chart = tokens[chart_start:chart_end]
    for i in range(1, len(chart) - 1):
        if chart[i : i + 2] == ["Grok 4.7", "(xhigh)"] and re.fullmatch(
            r"[\d,]+", chart[i - 1]
        ):
            rows.append(
                build_result_row(
                    spec,
                    "Grok 4.7 (xhigh)",
                    "gdpval-grok-4-7-elo",
                    numeric_cell(chart[i - 1]),
                    benchmarks_by_id=benchmarks_by_id,
                    model_aliases=model_aliases,
                )
            )
            break
    return rows


def parse_plain_text_source_scores(
    text: str,
    spec: dict[str, Any],
    *,
    benchmarks_by_id: dict[str, dict[str, Any]],
    model_aliases: dict[str, list[str]],
) -> list[dict[str, Any]]:
    text_columns = [str(column) for column in spec.get("textColumns", [])]
    column_models = [spec.get("columns", {}).get(column) for column in text_columns]
    if not any(column_models):
        return []
    results: list[dict[str, Any]] = []
    row_labels = sorted(
        spec.get("rowLabels", {}).items(), key=lambda item: len(item[0]), reverse=True
    )
    for raw_line in text.splitlines():
        line = clean_markdown_cell(raw_line)
        if not line:
            continue
        for label, benchmark_id in row_labels:
            tail = line_tail_after_label(line, label)
            if tail is None:
                continue
            values = [
                numeric_cell(match.group(0))
                for match in re.finditer(r"-?\d+(?:,\d{3})*(?:\.\d+)?", tail)
            ]
            values = [value for value in values if value is not None]
            if len(values) < len(column_models):
                continue
            for index, model_name in enumerate(column_models):
                if not model_name:
                    continue
                results.append(
                    build_result_row(
                        spec,
                        str(model_name),
                        str(benchmark_id),
                        values[index],
                        benchmarks_by_id=benchmarks_by_id,
                        model_aliases=model_aliases,
                    )
                )
            break
    return results


def markdown_tables(text: str) -> list[list[list[str]]]:
    tables: list[list[list[str]]] = []
    current: list[list[str]] = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("|") and stripped.endswith("|"):
            cells = [clean_markdown_cell(cell) for cell in stripped.strip("|").split("|")]
            if is_markdown_separator(cells):
                continue
            current.append(cells)
        else:
            if current:
                tables.append(current)
                current = []
    if current:
        tables.append(current)
    return tables


def html_tables(text: str) -> list[list[list[str]]]:
    if "<table" not in text.lower():
        return []
    parser = _HTMLTableParser()
    parser.feed(text)
    return parser.tables


def embedded_sheet_tables(text: str) -> list[list[list[str]]]:
    """Extract sheet-style benchmark data serialized in Next.js flight scripts."""

    tables: list[list[list[str]]] = []
    pattern = re.compile(
        r"<script>\s*self\.__next_f\.push\(\[1,(\"(?:\\.|[^\"\\])*\")\]\)\s*</script>",
        re.DOTALL,
    )
    for match in pattern.finditer(text):
        try:
            serialized = json.loads(match.group(1))
            payload = json.loads(serialized)
        except (json.JSONDecodeError, TypeError):
            continue
        data = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(data, list) or not data:
            continue

        model_labels: list[str] = []
        for item in data:
            if not isinstance(item, dict):
                continue
            for score in item.get("scores", []):
                if not isinstance(score, dict):
                    continue
                model_label = clean_markdown_cell(str(score.get("model") or ""))
                if model_label and model_label not in model_labels:
                    model_labels.append(model_label)
        if not model_labels:
            continue

        table = [["Benchmark", *model_labels]]
        for item in data:
            if not isinstance(item, dict):
                continue
            benchmark = clean_markdown_cell(str(item.get("benchmark") or ""))
            if not benchmark:
                continue
            score_by_model = {
                clean_markdown_cell(str(score.get("model") or "")): str(
                    score.get("value") or ""
                )
                for score in item.get("scores", [])
                if isinstance(score, dict)
            }
            table.append(
                [benchmark, *(score_by_model.get(model, "") for model in model_labels)]
            )
        if len(table) > 1:
            tables.append(table)
    return tables


def dedupe_result_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    deduped: dict[tuple[Any, Any, Any], dict[str, Any]] = {}
    for row in rows:
        deduped[(row.get("sourceId"), row.get("model"), row.get("benchmarkId"))] = row
    return list(deduped.values())


def benchmark_id_from_row(
    row: list[str],
    benchmark_by_key: dict[str, str],
    *,
    allow_fuzzy: bool = True,
    allow_attached_footnote: bool = False,
) -> str | None:
    normalized_cells = [normalize_label(cell) for cell in row[:2]]
    combined_key = normalize_label(" ".join(row[:2]))
    exact_candidates = [
        combined_key,
        normalized_cells[1] if len(normalized_cells) > 1 else "",
        normalized_cells[0] if normalized_cells else "",
    ]
    for key in exact_candidates:
        if key in benchmark_by_key:
            return benchmark_by_key[key]
    if allow_attached_footnote:
        reviewed_keys = sorted(benchmark_by_key, key=len, reverse=True)
        for key in exact_candidates:
            for benchmark_key in reviewed_keys:
                if re.fullmatch(rf"{re.escape(benchmark_key)} ?\d{{1,2}}", key):
                    return benchmark_by_key[benchmark_key]
    if not allow_fuzzy:
        return None
    fuzzy_candidates = [
        combined_key,
        normalized_cells[0] if normalized_cells else "",
        normalized_cells[1] if len(normalized_cells) > 1 else "",
    ]
    for key in fuzzy_candidates:
        for benchmark_key, benchmark_id in sorted(
            benchmark_by_key.items(), key=lambda item: len(item[0]), reverse=True
        ):
            if benchmark_key and (key.startswith(benchmark_key) or benchmark_key in key):
                return benchmark_id
    return None


def line_tail_after_label(line: str, label: str) -> str | None:
    index = line.lower().find(label.lower())
    if index >= 0:
        return line[index + len(label) :]
    normalized_line = normalize_label(line)
    normalized_label = normalize_label(label)
    if normalized_line.startswith(normalized_label):
        return line
    return None


def clean_markdown_cell(cell: str) -> str:
    cell = re.sub(r"<[^>]+>", " ", cell)
    cell = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", cell)
    cell = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", cell)
    cell = cell.replace("`", "").replace("*", "")
    cell = cell.replace("$", "")
    cell = re.sub(r"_\{([^}]*)\}", r" \1", cell)
    return re.sub(r"\s+", " ", cell).strip()


def is_markdown_separator(cells: list[str]) -> bool:
    return bool(cells) and all(re.fullmatch(r":?-{2,}:?", cell.strip()) for cell in cells)


def numeric_cell(cell: str) -> float | None:
    if not cell or cell.strip() in {"-", "—", "–"}:
        return None
    match = re.search(r"-?\d+(?:,\d{3})*(?:\.\d+)?", cell)
    if not match:
        return None
    return float(match.group(0).replace(",", ""))


def numeric_cell_values(cell: str) -> list[float]:
    cell = re.sub(r"\bpass\s*@\s*\d+\b", " ", cell or "", flags=re.IGNORECASE)
    return [
        float(match.group(0).replace(",", ""))
        for match in re.finditer(r"-?\d+(?:,\d{3})*(?:\.\d+)?", cell)
    ]


def find_label_index(tokens: list[str], label: str) -> int | None:
    normalized_label = normalize_label(label)
    for index, token in enumerate(tokens):
        if normalize_label(token).startswith(normalized_label):
            return index
    return None


def next_percent_values(tokens: list[str], count: int) -> list[float | None]:
    values: list[float | None] = []
    for token in tokens:
        if token == "-":
            values.append(None)
        else:
            match = re.search(r"(-?\d+(?:\.\d+)?)\s*%", token)
            if not match:
                continue
            values.append(float(match.group(1)))
        if len(values) == count:
            return values
    return values


def normalize_label(value: str) -> str:
    normalized = unicodedata.normalize("NFKC", value).casefold().replace("τ", "tau")
    return re.sub(r"[^a-z0-9]+", " ", normalized).strip()
