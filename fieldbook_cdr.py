"""Store project decisions as OKF documents from an enabled conversation skill."""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import msvcrt
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from fieldbook_install import (apply_plan, current, inspect_install, local_path, plan_install,
                               write_bytes)

BUNDLE = ".fieldbook"
SETTINGS = ".enabled.json"
START = "<!-- fieldbook:start -->"
END = "<!-- fieldbook:end -->"
PRIVATE = "/*\n"
TRACKED = PRIVATE + "!/.gitignore\n!/index.md\n!/decisions/\n"
INDEX = '---\nokf_version: "0.3"\ntitle: "Fieldbook"\n---\n\n# 案件の決定記録\n\n* [CDR](decisions/)\n'
TOPIC = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
RECORD_ID = re.compile(r"(?:cdr|memo)-[0-9a-f]{32}")
OUTCOMES = ("adopted", "declined", "deferred", "unclear")
CDR_SUBTYPES = ("ADR", "BDR", "DDR")


def child(path):
    return local_path(path)


def as_text(value, label, *, optional=False):
    if value is None and optional:
        return None
    if not isinstance(value, str) or not value.strip() or "\x00" in value:
        raise ValueError(f"{label} に空でない文字列が必要です")
    return value


def as_object(value, required, optional=()):
    if not isinstance(value, dict) or not set(required) <= value.keys() or value.keys() - set(required) - set(optional):
        raise ValueError("入力の必須項目と許可された項目を確認してください")
    return value


def reject_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"キーが重複しています: {key}")
        result[key] = value
    return result


def json_value(raw):
    return json.loads(raw, object_pairs_hook=reject_duplicate_keys)


def atomic_write(path, text):
    write_bytes(path, text.encode("utf-8"))


@contextlib.contextmanager
def locked(bundle):
    with child(bundle / ".lock").open("a+b") as lock:
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as error:
            raise ValueError("この案件に記録中です。少し待って同じ入力を再送してください") from error
        try:
            yield
        finally:
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)


def skill_instruction(project, *, previous=False):
    bundle = project / BUNDLE
    trigger = ("この案件で会話から決定を拾うときは" if previous else
               "案件での対話開始時、ターミナルの利用再開時、決定を拾うときは")
    return (
        f"{START}\n"
        "## Fieldbookの会話記録\n\n"
        f"{trigger}、まず `{bundle.name}/.skill.md` にある案内を読む。\n"
        "本人が後続作業に影響する判断をしたターンに、Fieldbookスキルの記録手順を実行する。\n"
        "案内がこの端末にあるときに使用する。\n"
        f"{END}"
    )


def set_tracking(bundle, tracking):
    ignore = child(bundle / ".gitignore")
    old = ignore.read_text(encoding="utf-8") if ignore.exists() else ""
    if old not in ("", PRIVATE, TRACKED):
        raise ValueError("既存の .fieldbook/.gitignore を確認してください")
    atomic_write(ignore, TRACKED if tracking else PRIVATE)


def instructions_plan(project, remove=False):
    raw = current(project / "AGENTS.md")
    new_block = skill_instruction(project)
    block = new_block
    text = (raw or b"").decode("utf-8-sig").replace("\r\n", "\n")
    newline = b"\r\n" if raw and b"\r\n" in raw else b"\n"
    if START in text or END in text:
        if block not in text:
            block = skill_instruction(project, previous=True)
        if text.count(START) != 1 or text.count(END) != 1 or block not in text:
            raise ValueError("AGENTS.md の既存のFieldbook案内を確認してください")
        if remove or block != new_block:
            # Preserve everything outside the managed block, including any later additions.
            pattern = re.compile(b"\r?\n".join(re.escape(line.encode()) for line in block.splitlines()))
            match = pattern.search(raw)
            if not match:
                raise ValueError("AGENTS.md の案内を確認してください")
            before, after = raw[:match.start()], raw[match.end():]
            if not remove:
                return {"AGENTS.md": before + new_block.encode().replace(b"\n", newline) + after}
            if before.endswith(b"\r\n\r\n"):
                before = before[:-4]
            elif before.endswith(b"\n\n"):
                before = before[:-2]
            if not after.strip():
                after = b""
            return {"AGENTS.md": before + after}
        return {}
    if remove:
        return {}
    content = (raw + newline * 2 if raw is not None else b"") + block.encode().replace(b"\n", newline) + newline
    return {"AGENTS.md": content}


def initialize(project, bundle, command):
    if command == "init":
        bundle.mkdir(exist_ok=True)
    else:
        require_enabled(project, bundle)
    with locked(bundle):
        if command != "init":
            require_enabled(project, bundle)
        remove = command == "uninstall"
        instructions = instructions_plan(project, remove)
        files, recovery = plan_install(project, remove)
        if not remove:
            if current(bundle / ".gitignore") is None:
                files[f"{BUNDLE}/.gitignore"] = PRIVATE.encode()
            for name in ("decisions", ".memos", ".pending"):
                child(bundle / name).mkdir(exist_ok=True)
            index = child(bundle / "index.md")
            if not index.exists():
                files[f"{BUNDLE}/index.md"] = INDEX.encode()
        files.update(instructions)
        files[f"{BUNDLE}/{SETTINGS}"] = None if remove else (json.dumps({"project": str(project)}) + "\n").encode()
        apply_plan(project, files)
        return recovery


def diagnose(project, bundle):
    _, problems = inspect_install(project)
    try:
        require_enabled(project, bundle)
        if instructions_plan(project):
            problems.append("AGENTS.md に案内がありません")
    except ValueError as error:
        problems.append(str(error))
    for name in ("decisions", ".memos", ".pending"):
        if not child(bundle / name).is_dir():
            problems.append("不足: " + name)
    for name in ("index.md", ".gitignore"):
        if not child(bundle / name).is_file():
            problems.append("不足: " + name)
    return {"status": "error" if problems else "ok", "problems": problems}


def require_enabled(project, bundle):
    marker = child(bundle / SETTINGS)
    if not marker.is_file() or json_value(marker.read_text(encoding="utf-8")) != {"project": str(project)}:
        raise ValueError("対象の案件で先に init を実行してください")


def md_literal(text):
    return re.sub(r"([\\`*_{}\[\]<>()#+!.|~&-])", r"\\\1", text)


YAML_ESCAPES = {
    codepoint: f"\\u{codepoint:04x}"
    for codepoint in (*range(0x7F, 0xA0), 0x2028, 0x2029)
}


def yaml_value(value):
    # JSON flow values are valid YAML 1.2. Escape additional YAML control characters.
    return json.dumps(value, ensure_ascii=False).translate(YAML_ESCAPES)


def frontmatter(values):
    return "---\n" + "".join(f"{key}: {yaml_value(value)}\n" for key, value in values.items()) + "---\n"


def read_document(path):
    original = child(path).read_bytes()
    raw = original.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
    try:
        head, body = raw.removeprefix("---\n").split("\n---\n", 1)
        fields = [line.split(": ", 1) for line in head.splitlines()]
        meta = reject_duplicate_keys((key, json_value(value)) for key, value in fields)
        if not raw.startswith("---\n") or meta["x-fieldbook-id"] != path.stem:
            raise ValueError("ID が一致しません")
        return meta, body, original
    except (ValueError, KeyError) as error:
        raise ValueError(f"Fieldbookのメタデータを読み取れません: {path.name}") from error


def read_record(path):
    return read_document(path)[0]


def records_at(bundle):
    return {
        path.stem: read_record(path)
        for name, prefix in (("decisions", "cdr-"), (".memos", "memo-"))
        for path in sorted(child(bundle / name).glob(prefix + "*.md"))
        if RECORD_ID.fullmatch(path.stem)
    }


def successor(records, record_id, relation):
    return next((key for key, value in records.items() if value.get(relation) == record_id), None)


def turn_sources(turns):
    if not isinstance(turns, list) or not turns:
        raise ValueError("元発言 turns を指定してください")
    result = {}
    for item in turns:
        item = as_object(item, ("ref", "actor", "text"))
        ref = as_text(item["ref"], "発言の参照")
        if len(ref.splitlines()) != 1 or ref in result or item["actor"] not in ("human", "ai", "tool"):
            raise ValueError("発言の参照は一意にし、発言者を指定してください")
        result[ref] = (item["actor"], as_text(item["text"], "元発言"))
    return result


def human_evidence(evidence, turns, label):
    evidence = as_object(evidence, ("ref", "quote"))
    ref = as_text(evidence["ref"], label + "の出典")
    quote = as_text(evidence["quote"], label + "の引用")
    actor, text = turns.get(ref, ("", ""))
    if actor != "human" or quote not in text:
        raise ValueError(f"{label}は本人の元発言から連続した原文を引用してください")
    return ref, quote


def intesia_evidence(project, evidence, turns, label):
    if not isinstance(evidence, dict) or "path" not in evidence:
        return human_evidence(evidence, turns, label)
    evidence = as_object(evidence, ("path", "quote"))
    relative = Path(as_text(evidence["path"], "Intesia文書のパス"))
    document = (project / relative).resolve()
    if relative.is_absolute() or not document.is_relative_to(project) or document.suffix.lower() != ".md":
        raise ValueError("Intesia文書は同じ案件内の相対 Markdown パスを指定してください")
    if (project / relative).absolute() != document or not document.is_file():
        raise ValueError("Intesia文書は案件内の実体ファイルを指定してください")
    quote = as_text(evidence["quote"], label + "の引用")
    if quote not in document.read_text(encoding="utf-8-sig"):
        raise ValueError(f"{label}は指定したIntesia文書にある原文を指定してください")
    return document.as_uri(), quote


CONTEXT_FIELDS = ("who", "when", "where", "why", "how", "what")
OPTIONAL_INTESIA_FIELDS = ("actor", "context", "expected_result")
INTESIA_LABELS = {
    "actor": "主体",
    "context.who": "文脈（誰が）",
    "context.when": "文脈（いつ）",
    "context.where": "文脈（どこで）",
    "context.why": "文脈（なぜ）",
    "context.how": "文脈（どうやって）",
    "context.what": "文脈（何を）",
    "expected_result": "期待結果",
}


def read_intents(project, data, turns):
    if "intent" in data and "intents" in data:
        raise ValueError("intent と intents はどちらか一方を指定してください")
    entries = data.get("intents", [])
    if "intents" not in data and data.get("intent") is not None:
        entries = [{"intent": data["intent"]}]
    if not isinstance(entries, list):
        raise ValueError("intents は配列で指定してください")

    result = []
    quotes = set()
    for entry in entries:
        entry = as_object(entry, ("intent",), OPTIONAL_INTESIA_FIELDS)
        fields = {"intent": intesia_evidence(project, entry["intent"], turns, "意図")}
        quote = fields["intent"][1]
        if quote in quotes:
            raise ValueError("同じ意図の原文が複数指定されています")
        quotes.add(quote)
        for field in OPTIONAL_INTESIA_FIELDS:
            if field not in entry:
                continue
            if field == "context":
                context = as_object(entry[field], (), CONTEXT_FIELDS)
                for key in CONTEXT_FIELDS:
                    if key in context:
                        name = f"context.{key}"
                        fields[name] = intesia_evidence(project, context[key], turns, INTESIA_LABELS[name])
            else:
                fields[field] = intesia_evidence(project, entry[field], turns, INTESIA_LABELS[field])
        result.append(fields)
    return result


def cited_quote(source, sources):
    ref, quote = source
    lines = "\n".join("> " + md_literal(line) for line in quote.splitlines())
    return lines + f"\n\n出典 [^{sources[ref]['id']}]\n\n"


def evidence_block(label, source, sources, fallback):
    content = cited_quote(source, sources) if source is not None else fallback + "\n\n"
    return f"## {label}\n\n" + content


def render_intents(intents, sources, cdr_id):
    body = ["## 意図\n\n"]
    if not intents:
        return body[0] + "確認待ち\n\n"
    yaml_lines = ["intents:"]
    for number, fields in enumerate(intents, start=1):
        if len(intents) > 1:
            body.append(f"### 意図 {number}\n\n")
        for field, source in fields.items():
            if field != "intent":
                body.append(f"**{INTESIA_LABELS[field]}**\n\n")
            body.append(cited_quote(source, sources))
        if cdr_id is None:
            continue
        intent_id = f"int-{cdr_id.removeprefix('cdr-')}-{number}"
        yaml_lines.append(f"  - id: {yaml_value(intent_id)}")
        yaml_lines.append(f"    intent: {yaml_value(fields['intent'][1])}")
        if "actor" in fields:
            yaml_lines.append(f"    actor: {yaml_value(fields['actor'][1])}")
        context = {field.removeprefix("context."): source[1]
                   for field, source in fields.items() if field.startswith("context.")}
        if context:
            yaml_lines.append(f"    context: {yaml_value(context)}")
        if "expected_result" in fields:
            yaml_lines.append(f"    expected_result: {yaml_value(fields['expected_result'][1])}")
    if cdr_id is not None:
        body.extend(("```yaml\n", "\n".join(yaml_lines), "\n```\n\n"))
    return "".join(body)


def publish(project, bundle, data, *, preview=False):
    data = as_object(data, ("topic", "title", "summary", "outcome", "turns", "decision"),
                     ("reason", "intent", "intents", "applies_when", "supersedes", "subtype", "inherits"))
    topic = as_text(data["topic"], "論点 ID")
    title = as_text(data["title"], "件名")
    summary = as_text(data["summary"], "決定または検討内容")
    outcome = data["outcome"]
    subtype = data.get("subtype")
    if "subtype" in data and subtype not in CDR_SUBTYPES:
        raise ValueError(f"subtype は {'、'.join(CDR_SUBTYPES)} のいずれかを指定してください")
    if not TOPIC.fullmatch(topic) or len(topic) > 80 or outcome not in OUTCOMES or len(title.splitlines()) != 1:
        raise ValueError("論点ID、1行の件名、採否を確認してください")
    turns = turn_sources(data["turns"])
    decision = human_evidence(data["decision"], turns, "判断")
    reason = human_evidence(data["reason"], turns, "理由") if data.get("reason") is not None else None
    applies = human_evidence(data["applies_when"], turns, "適用条件") if data.get("applies_when") is not None else None
    intents = read_intents(project, data, turns)
    older = as_text(data.get("supersedes"), "旧CDR ID", optional=True)
    if older is not None and (not RECORD_ID.fullmatch(older) or not older.startswith("cdr-")):
        raise ValueError("旧CDR IDの形式が違います")
    inherited = data.get("inherits", [])
    if not isinstance(inherited, list) or any(
        not isinstance(key, str) or not key.startswith("cdr-") or not RECORD_ID.fullmatch(key)
        for key in inherited
    ):
        raise ValueError("inherits には引継ぎ元のCDR IDを配列で指定してください")
    if len(set(inherited)) != len(inherited) or older in inherited:
        raise ValueError("引継ぎ元のCDR IDが重複しています")
    finalized = outcome != "unclear" and bool(intents)
    status = "decision" if finalized else "decision-unclear" if outcome == "unclear" else "intent-missing"
    # Deduplicate a decision turn even if its title or wording is summarized differently on a retry.
    identity = json.dumps([topic, decision[0], outcome, older], ensure_ascii=True)
    digest = hashlib.sha256(identity.encode("ascii")).hexdigest()[:32]
    record_id = ("cdr-" if finalized else "memo-") + digest
    path = child(bundle / ("decisions" if finalized else ".memos") / f"{record_id}.md")

    records = records_at(bundle)
    if record_id in records:
        return {"id": record_id, "status": status, "path": str(path), "replayed": True}
    if any(key not in records for key in inherited):
        raise ValueError("引継ぎ元のCDRがこの案件に存在しません")
    resolved_memo = None
    if finalized:
        active = [
            key for key, record in records.items()
            if key.startswith("cdr-") and record["x-fieldbook-topic"] == topic
            and not successor(records, key, "x-fieldbook-supersedes")
        ]
        if active != ([older] if older else []):
            raise ValueError("論点の現行CDRを確認し、変更の場合はそのIDを supersedes に指定してください")
        pending = [
            key for key, record in records.items()
            if key.startswith("memo-") and record["x-fieldbook-topic"] == topic
            and not successor(records, key, "x-fieldbook-resolves")
        ]
        if len(pending) == 1:
            resolved_memo = pending[0]

    sources = {}
    for source in (decision, reason, *(source for fields in intents for source in fields.values()), applies):
        if source is not None and source[0] not in sources:
            ref = source[0]
            resource = ref if ref.startswith(("https://", "http://", "file:///")) else f"会話の発言 {ref}"
            sources[ref] = {"id": f"source-{len(sources) + 1}", "resource": resource}
    meta = {
        "type": "CDR" if finalized else "Fieldbook Memo",
        **({"subtype": subtype} if finalized and subtype is not None else {}),
        "title": title,
        "sources": list(sources.values()),
        "generated": {"by": "fieldbook/1", "at": datetime.now(timezone.utc).isoformat(timespec="seconds")},
        "x-fieldbook-id": record_id,
        "x-fieldbook-topic": topic,
        "x-fieldbook-outcome": outcome,
        "x-fieldbook-status": status,
    }
    if older and finalized:
        meta["x-fieldbook-supersedes"] = older
    if inherited and finalized:
        meta["x-fieldbook-inherits"] = inherited
    if resolved_memo:
        meta["x-fieldbook-resolves"] = resolved_memo
    label = {"adopted": "採用", "declined": "不採用", "deferred": "見送り", "unclear": "判断未確定"}[outcome]
    body = f"\n# {md_literal(title)}\n\n{label}\n\n{md_literal(summary)}\n\n"
    body += evidence_block("判断の根拠発言", decision, sources, None)
    body += evidence_block("理由", reason, sources, "会話に記録なし")
    body += render_intents(intents, sources, record_id if finalized else None)
    body += evidence_block("適用条件", applies, sources, "会話に記録なし")
    if older and finalized:
        body += f"後継元 [旧CDR]({older}.md)\n\n"
    if inherited and finalized:
        body += "## 引継ぎ元\n\n" + "".join(f"- [{key}]({key}.md)\n" for key in inherited) + "\n"
    for ref, entry in sources.items():
        plain = f"[出典ファイル]({ref})" if ref.startswith("file:///") else md_literal(ref)
        body += f"[^{entry['id']}]: {plain}\n"
    if not preview:
        atomic_write(path, frontmatter(meta) + body)
    return {"id": record_id, "status": status, "path": str(path), "resolved_memo": resolved_memo}


def list_records(bundle, topic=None, identifier=None):
    records = records_at(bundle)
    result = []
    for key, meta in records.items():
        if (topic and meta["x-fieldbook-topic"] != topic) or (identifier and key != identifier):
            continue
        cdr = key.startswith("cdr-")
        next_id = successor(records, key, "x-fieldbook-supersedes" if cdr else "x-fieldbook-resolves")
        path = bundle / ("decisions" if cdr else ".memos") / f"{key}.md"
        result.append({
            "id": key,
            "path": str(path),
            "title": meta["title"],
            "topic": meta["x-fieldbook-topic"],
            "status": ("superseded" if cdr else "resolved") if next_id else meta["x-fieldbook-status"],
            "next_cdr": next_id,
            **({"subtype": meta["subtype"]} if cdr and "subtype" in meta else {}),
            **({"inherits": meta["x-fieldbook-inherits"]} if cdr and "x-fieldbook-inherits" in meta else {}),
        })
    if identifier and not result:
        raise ValueError("指定された記録が見つかりません")
    return result[0] if identifier else result


def check_document(path, cdr):
    from fieldbook_dashboard import EVIDENCE, INTESIA_BLOCK, UNESCAPE

    meta, body, _ = read_document(path)
    if not RECORD_ID.fullmatch(path.stem) or not path.stem.startswith("cdr-" if cdr else "memo-"):
        raise ValueError("ファイル名が不正です")
    if meta["type"] != ("CDR" if cdr else "Fieldbook Memo") or not TOPIC.fullmatch(meta["x-fieldbook-topic"]):
        raise ValueError("記録種別または論点が不正です")
    as_text(meta["title"], "件名")
    status = meta["x-fieldbook-status"]
    outcome = meta["x-fieldbook-outcome"]
    expected = "decision" if cdr else "decision-unclear" if outcome == "unclear" else "intent-missing"
    if outcome not in OUTCOMES or status != expected or (cdr and outcome == "unclear"):
        raise ValueError("採否と状態が一致しません")
    if "subtype" in meta and (not cdr or meta["subtype"] not in CDR_SUBTYPES):
        raise ValueError("分類が不正です")
    sources = {entry["id"]: as_text(entry["resource"], "出典") for entry in meta["sources"]}
    if len(sources) != len(meta["sources"]) or not sources:
        raise ValueError("出典が空または重複しています")
    decision = re.search(r"^## 判断の根拠発言\n\n", body, re.M)
    if not decision or not EVIDENCE.match(body, decision.end()):
        raise ValueError("判断の引用がありません")
    for ref in re.findall(r"^出典 \[\^([^\]]+)\]$", body, re.M):
        if ref not in sources:
            raise ValueError("出典IDが一致しません")
    section = re.search(r"^## 意図\n(.*?)(?=^## |\Z)", body, re.M | re.S)
    if not section:
        raise ValueError("意図の節がありません")
    if not cdr:
        if "```yaml" in section[1]:
            raise ValueError("メモに確定用YAMLがあります")
        if status == "intent-missing" and section[1].strip() != "確認待ち":
            raise ValueError("メモの意図と状態が一致しません")
        return False
    block = INTESIA_BLOCK.search(section[1])
    if not block:
        if "```" in section[1] or not EVIDENCE.search(section[1]):
            raise ValueError("Intesiaまたは意図の引用が不正です")
        return True  # Pre-YAML records remain readable, never silently upgrade them.

    # Compare the complete generated YAML to the quotes, including optional fields.
    fields = {label: name for name, label in INTESIA_LABELS.items()}
    intents = []
    end = 0
    for quote in EVIDENCE.finditer(section[1][:block.start()]):
        label = re.search(r"^\*\*(.+)\*\*$", section[1][end:quote.start()], re.M)
        end = quote.end()
        if not label:
            intents.append({})
        key = fields[label[1]] if label else "intent"
        value = UNESCAPE.sub(r"\1", "\n".join(line[2:] for line in quote[1].splitlines()))
        if not intents or key in intents[-1] or not value.strip():
            raise ValueError("意図の引用が不正です")
        intents[-1][key] = (quote[2], value)
    if not intents:
        raise ValueError("意図の根拠がありません")
    canonical = render_intents(intents, {k: {"id": k} for k in sources}, path.stem)
    if canonical.strip() != ("## 意図\n" + section[1]).strip():
        raise ValueError("IntesiaのID・値・出典と引用が一致しません")
    return False


PENDING_NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,99}\.md")


def validate_records(project, bundle, apply, expected_hash=None):
    problems, legacy, drafts = [], [], []
    count = 0
    for folder in ("decisions", ".memos"):
        directory = child(bundle / folder)
        if not directory.is_dir():
            problems.append("不足: " + folder)
            continue
        for path in sorted(directory.glob("*.md")):
            try:
                if check_document(path, folder == "decisions"):
                    legacy.append(path.name)
                count += 1
            except (ValueError, KeyError, TypeError, OSError) as error:
                problems.append(f"{path.name}: {error}")
    pending = child(bundle / ".pending")
    if apply is not None and not PENDING_NAME.fullmatch(apply):
        raise ValueError("未検証ファイルの名前だけを指定してください")
    if not pending.is_dir():
        problems.append(".pending がありません。配布版から init してください")
    if not problems:
        paths = [pending / apply] if apply else sorted(pending.glob("*.md"))
        for path in paths:
            try:
                if not child(path).is_file():
                    raise ValueError("未検証ファイルがありません。validate で現在の一覧を確認してください")
                raw = path.read_bytes()
                if len(raw) > 1_048_576:
                    raise ValueError("入力が上限を超えました")
                fingerprint = hashlib.sha256(raw).hexdigest()
                if expected_hash and expected_hash != fingerprint:
                    raise ValueError("検証後に入力が変わりました。validate からやり直してください")
                text = raw.decode("utf-8-sig").replace("\r\n", "\n").strip()
                match = re.fullmatch(r"# Fieldbook 未検証\n\n```json\n(.+)\n```", text, re.S)
                if not match or not PENDING_NAME.fullmatch(path.name):
                    raise ValueError("未検証Markdownの形式またはファイル名を確認してください")
                data = json_value(match[1])
                result = publish(project, bundle, data, preview=not apply)
                if apply and not result.get("replayed"):
                    if path.read_bytes() != raw:
                        raise ValueError("処理中に入力が変更されたため未検証ファイルを残しました")
                    path.unlink()
                draft = {"file": path.name, "topic": data["topic"], "title": data["title"],
                         "id": result["id"], "status": result["status"],
                         "replayed": result.get("replayed", False)}
                if not apply and not draft["replayed"]:
                    draft["apply_command"] = (
                        f"python -B -X utf8 $fieldbook --project $project validate "
                        f"--apply {path.name} --sha256 {fingerprint}"
                    )
                drafts.append(draft)
            except (ValueError, KeyError, TypeError, OSError) as error:
                problems.append(f"{path.name}: {error}")
    status = "error" if problems else "applied" if apply else "ok"
    if problems:
        message = "problems の項目を確認してください。エラーのある入力は取り込んでいません。"
    elif not drafts:
        message = "未検証の入力はありません。追加操作は不要です。"
    elif apply and not drafts[0]["replayed"]:
        message = "取り込みました。validate で残りの入力を確認できます。"
    elif all(item["replayed"] for item in drafts):
        message = "登録済みのIDです。重複登録せず入力を残しました。"
        if apply:
            status = "replayed"
    else:
        message = "本人の元発言と照合できた入力だけ、apply_command で取り込めます。"
    return {"status": status, "checked": count, "legacy": legacy, "drafts": drafts,
            "problems": problems, "message": message}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--project", type=Path, required=True)
    commands = cli.add_subparsers(dest="command", required=True)
    for command in ("init", "update", "uninstall", "doctor"):
        commands.add_parser(command)
    validate = commands.add_parser("validate")
    validate.add_argument("--apply", metavar="NAME.md", help="指定した未検証の入力1件を検証して保存")
    validate.add_argument("--sha256", help="検証時と同じ入力だけを取り込む")
    tracking = commands.add_parser("git-tracking")
    tracking.add_argument("mode", choices=("on", "off"))
    commands.add_parser("capture")
    listing = commands.add_parser("list")
    listing.add_argument("--topic")
    show = commands.add_parser("show")
    show.add_argument("id")
    commands.add_parser("dashboard", help="案件のCDRから閲覧用HTMLを生成")
    args = cli.parse_args()
    if args.command == "validate" and args.sha256 is not None:
        if not args.apply or not re.fullmatch(r"[0-9a-f]{64}", args.sha256):
            cli.error("--sha256 は --apply と検証結果のハッシュを指定してください")

    try:
        project = local_path(args.project, exists=True)
        if not project.is_dir() or project == project.parent:
            raise ValueError("特定の案件フォルダを指定してください")
        bundle = child(project / BUNDLE)
        if args.command == "doctor":
            result = diagnose(project, bundle)
        elif args.command in ("init", "update", "uninstall"):
            recovery = initialize(project, bundle, args.command)
            status = {"init": "enabled", "update": "updated", "uninstall": "uninstalled"}
            result = {"status": status[args.command], "path": str(bundle)}
            if recovery:
                reused = sum(action == "reused" for action in recovery.values())
                result["recovery"] = recovery
                result["message"] = (
                    f"残存資材を確認して再設定しました。再利用 {reused} 件、更新 {len(recovery)-reused} 件。"
                    "削除済みの記録は復元されません。"
                )
        else:
            require_enabled(project, bundle)
            if args.command == "validate":
                with locked(bundle):
                    result = validate_records(project, bundle, args.apply, args.sha256)
            elif args.command == "capture":
                raw = sys.stdin.buffer.read(1_048_577)
                if len(raw) > 1_048_576:
                    raise ValueError("会話入力が上限を超えました")
                data = json_value(raw.decode("utf-8-sig"))
                with locked(bundle):
                    result = publish(project, bundle, data)
            elif args.command == "git-tracking":
                with locked(bundle):
                    set_tracking(bundle, args.mode == "on")
                result = {"git_tracking": args.mode}
            elif args.command == "list":
                result = list_records(bundle, topic=args.topic)
            elif args.command == "dashboard":
                from fieldbook_dashboard import render_dashboard

                with locked(bundle):
                    documents = [
                        read_document(path)
                        for path in sorted(child(bundle / "decisions").glob("cdr-*.md"))
                        if RECORD_ID.fullmatch(path.stem)
                    ]
                    output = child(bundle / "dashboard.html")
                    atomic_write(output, render_dashboard(project.name, documents, INTESIA_LABELS))
                result = {"path": str(output), "records": len(documents)}
            else:
                result = list_records(bundle, identifier=args.id)
        print(json.dumps(result, ensure_ascii=False))
        if isinstance(result, dict) and result.get("status") == "error":
            cli.exit(1)
    except (OSError, UnicodeError, ValueError) as error:
        cli.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
