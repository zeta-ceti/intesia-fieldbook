"""Build a local, read-only snapshot from Fieldbook-generated Markdown."""

import base64
import json
import re
from collections import defaultdict
from datetime import datetime, timezone
from itertools import combinations
from pathlib import Path


ASSETS = Path(__file__).resolve().with_name("dashboard")
EVIDENCE = re.compile(r"((?:^> .*\n)+)\n出典 \[\^([a-zA-Z0-9-]+)\]", re.M)
INTENT_HEADINGS = re.compile(r"^### 意図 \d+\n", re.M)
INTESIA_BLOCK = re.compile(r"^```yaml\nintents:\n(.*?)^```$", re.M | re.S)
IDS = re.compile(r'^  - id: (.+)$', re.M)
FIELD = re.compile(r'^    (intent|actor|context|expected_result): (.+)$', re.M)
UNESCAPE = re.compile(r'\\([\\`*_{}\[\]<>()#+!.|~&-])')


def json_script(value):
    return json.dumps(value, ensure_ascii=True, separators=(",", ":")).replace("<", "\\u003c")


def recorded_at(entry):
    try:
        at = datetime.fromisoformat(entry["generated"]["at"].replace("Z", "+00:00"))
        return at.astimezone(timezone.utc).isoformat() if at.tzinfo is not None else None
    except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
        return None


def intention_rows(record_id, markdown, sources, labels):
    section = re.search(r"^## 意図\n(.*?)(?=^## |\Z)", markdown, re.M | re.S)
    if not section:
        return []
    content = section[1]
    block = INTESIA_BLOCK.search(content)
    groups = [group for group in INTENT_HEADINGS.split(content[:block.start()] if block else content) if group.strip()]
    values = []
    if block:
        # Fieldbook emits JSON scalars/flow maps inside this specific YAML block.
        parts = IDS.split(block[1])
        for identifier, data in zip(parts[1::2], parts[2::2]):
            fields = {key: json.loads(value) for key, value in FIELD.findall(data)}
            values.append((json.loads(identifier), fields))
    label_fields = {label: key for key, label in labels.items()}
    result = []
    for index, group in enumerate(groups):
        if index < len(values):
            identifier, fields = values[index]
        else:
            identifier, fields = f"{record_id}-legacy-intent-{index + 1}", {}
        citations = []
        end = 0
        for quote in EVIDENCE.finditer(group):
            heading = re.search(r"^\*\*(.+)\*\*\s*$", group[end:quote.start()], re.M)
            key = label_fields.get(heading[1], "") if heading else "intent"
            end = quote.end()
            if not key or quote[2] not in sources:
                continue
            excerpt = UNESCAPE.sub(r"\1", "\n".join(line[2:] for line in quote[1].splitlines()))
            value = fields.get(key) if not key.startswith("context.") else fields.get("context", {}).get(key[8:])
            citations.append({"field": labels.get(key, "意図"), "value": value or excerpt, "source": sources[quote[2]]})
        intent = fields.get("intent") or next((c["value"] for c in citations if c["field"] == "意図"), None)
        if intent:
            result.append({"id": identifier, "text": intent, "fields": citations})
    return result


def dashboard_data(project_name, documents, labels):
    records = []
    for meta, body, original in documents:
        identifier = meta["x-fieldbook-id"]
        sources = {s["id"]: s["resource"] for s in meta.get("sources", [])}
        records.append({
            "id": identifier, "title": meta["title"], "subtype": meta.get("subtype"),
            "topic": meta["x-fieldbook-topic"], "outcome": meta["x-fieldbook-outcome"],
            "at": recorded_at(meta), "previous": meta.get("x-fieldbook-supersedes"),
            "inherits": meta.get("x-fieldbook-inherits", []),
            "sources": list(sources.values()), "markdown": body.strip(),
            "original": base64.b64encode(original).decode("ascii"),
            "intents": intention_rows(identifier, body, sources, labels),
        })
    records.sort(key=lambda record: (record["at"] is None, record["at"] or "", record["id"]))
    by_id = {r["id"]: r for r in records}
    edges = []
    evidence_index = defaultdict(list)
    for record in records:
        identifier = record["id"]
        previous = by_id.get(record["previous"])
        if previous is not None:
            previous["next"] = identifier
            edges.append({"from": previous["id"], "to": identifier, "kind": "successor"})
        for origin in record["inherits"]:
            if origin in by_id:
                edges.append({"from": origin, "to": identifier, "kind": "inherits"})
        for intent in record["intents"]:
            edges.append({"from": identifier, "to": intent["id"], "kind": "intent"})
            # A file URI identifies an entire document, not a particular statement.
            refs = {f["source"] for f in intent["fields"] if f["source"].startswith(("会話の発言 ", "https://", "http://"))}
            for ref in sorted(refs):
                evidence_index[ref].append((identifier, intent["id"]))

    shared = defaultdict(list)
    for ref, owners in evidence_index.items():
        for (left, first), (right, second) in combinations(owners, 2):
            if left != right:
                shared[tuple(sorted((first, second)))].append(ref)
    edges.extend({"from": first, "to": second, "kind": "shared", "sources": sorted(refs)}
                 for (first, second), refs in sorted(shared.items()))
    return {
        "project": project_name, "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "records": records, "edges": edges,
    }


def render_dashboard(project_name, documents, labels):
    template = (ASSETS / "index.html").read_text(encoding="utf-8")
    archify = (ASSETS / "successor.sequence.html").read_text(encoding="utf-8")
    embed = (ASSETS / "archify-embed.html").read_text(encoding="utf-8")
    mark = (ASSETS / "fieldbook-mark.svg").read_bytes()
    replacements = {
        "THEME": (ASSETS / "theme.css").read_text(encoding="utf-8"),
        "MARK": mark.decode("utf-8"),
        "ICO": base64.b64encode((ASSETS.parent / "docs/assets/brand/favicon.ico").read_bytes()).decode("ascii"),
        "FAVICON": base64.b64encode(mark).decode("ascii"),
        "STYLE": (ASSETS / "dashboard.css").read_text(encoding="utf-8"),
        "PALETTES": (ASSETS / "theme-picker.js").read_text(encoding="utf-8"),
        "TIMELINE": (ASSETS / "timeline.js").read_text(encoding="utf-8"),
        "EXPORT": (ASSETS / "export.js").read_text(encoding="utf-8"),
        "IMPORT": json_script((ASSETS.parent / "docs" / "cdr-import.md").read_text(encoding="utf-8")),
        "UI": (ASSETS / "dashboard.js").read_text(encoding="utf-8"),
        "DATA": json_script(dashboard_data(project_name, documents, labels)),
        "ARCHIFY": json_script((embed + "\n</body>").join(archify.rsplit("</body>", 1))),
    }
    return re.sub(r"@@([A-Z]+)@@", lambda match: replacements[match[1]], template)
