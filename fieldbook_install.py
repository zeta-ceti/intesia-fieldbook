"""Project-local installation. Only fixed, owned files may be replaced or removed."""

import hashlib
import json
import os
import re
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SKILL = ".agents/skills/fieldbook/SKILL.md"
MANIFEST = ".fieldbook/install.json"
POINTER = ".fieldbook/.skill.md"
LOCAL_CLI = ".fieldbook/runtime/fieldbook_cdr.py"
# Installed skill before the automatic resume instructions. Only this exact
# project-local copy is recognised, never a filename or a matching heading.
PREVIOUS_SKILL_SHA256 = "bb1ba393d755d0ef41daa373e02e349e766214f5a0351e5cde05dc1b41844acf"
RUNTIME = (
    "LICENSE", "NOTICE", "fieldbook_install.py",
    "fieldbook_cdr.py",
    "fieldbook_dashboard.py",
    "docs/user-guide.html",
    "docs/user-guide.md",
    "docs/capture-format.md",
    "docs/cdr-import.md",
    "docs/intesia-yaml.schema.json",
    "dashboard/README.md",
    "dashboard/index.html",
    "dashboard/fieldbook-mark.svg",
    "docs/assets/brand/emblem.png",
    "docs/assets/brand/favicon.ico",
    "dashboard/dashboard.css",
    "dashboard/dashboard.js",
    "dashboard/timeline.js",
    "dashboard/export.js",
    "dashboard/theme.css",
    "dashboard/theme-picker.js",
    "dashboard/successor.sequence.html",
    "dashboard/successor.sequence.json",
    "dashboard/archify-embed.html",
    "dashboard/Archify.LICENSE",
    "dashboard/Archify.LICENSE-MIT",
    "dashboard/Archify.NOTICE",
    "dashboard/Archify.THIRD_PARTY_NOTICES.md",
    "dashboard/JetBrainsMono-OFL.txt",
)


def local_path(path, *, exists=False):
    resolved = path.resolve(strict=exists)
    if resolved.drive.upper() != "D:" or resolved != path.absolute():
        raise ValueError("D: 上の実体パスを指定してください。リンク経由の保存先は使えません")
    return resolved


def write_bytes(path, data):
    local_path(path)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=".fieldbook-write-")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def current(path):
    return path.read_bytes() if local_path(path).exists() else None


def managed_names():
    return {SKILL, POINTER, *(".fieldbook/runtime/" + name for name in RUNTIME)}


def inspect_install(project):
    raw = current(project / MANIFEST)
    if raw is None:
        return {}, ["install.json がありません。配布版から init してください"]
    try:
        hashes = json.loads(raw)
    except (ValueError, UnicodeError):
        hashes = None
    if (not isinstance(hashes, dict) or set(hashes) != managed_names()
            or not all(isinstance(h, str) and re.fullmatch("[0-9a-f]{64}", h) for h in hashes.values())):
        raise ValueError(
            f"{project / MANIFEST} の管理情報を読み取れません。案件をバックアップし、"
            "管理ファイルだけを案件外に退避して配布版から init を実行してください。"
            ".fieldbook 全体は削除しないでください。"
        )
    problems = []
    for name, expected in hashes.items():
        data = current(project / name)
        if data is None:
            problems.append("不足: " + name)
        elif digest(data) != expected:
            problems.append("変更あり: " + name)
    return hashes, problems


def installation_files(project):
    if ROOT == project / ".fieldbook/runtime":
        raise ValueError("導入・更新には展開した配布版の fieldbook_cdr.py を指定してください")
    content = {}
    for name in RUNTIME:
        path = ROOT / name
        if name in ("LICENSE", "NOTICE") and not path.exists():
            path = ROOT / "tools/public" / name
        content[".fieldbook/runtime/" + name] = local_path(path).read_bytes()
    skill = local_path(ROOT / SKILL).read_text(encoding="utf-8")
    content[SKILL] = skill.replace("../../../docs/", "../../../.fieldbook/runtime/docs/").encode()
    content[POINTER] = (
        f"案件ルート基準で `{SKILL}` を読む。\n\n"
        f"CLI は `python -B -X utf8 ./{LOCAL_CLI} --project .` を使う。\n"
        "ターミナルを使用でき、.fieldbook/.pending/ に入力があれば、スキルの「未検証分の再開」に従う。\n"
    ).encode()
    return content


def known_residue(name, existing, target, enabled):
    if name == SKILL:
        return digest(existing) == PREVIOUS_SKILL_SHA256
    if name != POINTER or not enabled:
        return False
    # Only replace a generated pointer, never free-form instructions.
    if existing == b"".join(target.splitlines(keepends=True)[:3]):
        return True
    return bool(re.fullmatch(
        r"Fieldbookの手順を `[^`\r\n]+/SKILL\.md` から読む。\n\n"
        r"CLI は `[^`\r\n]+/fieldbook_cdr\.py` を使う。\n?",
        existing.decode("utf-8-sig", errors="replace").replace("\r\n", "\n"),
    ))


def plan_install(project, remove=False):
    hashes, problems = inspect_install(project)
    if remove and not hashes:
        raise ValueError("管理対象が不明です。先に配布版から init してください")
    changed = [problem for problem in problems if problem.startswith("変更あり")]
    if changed:
        raise ValueError(
            "管理情報と異なる資材を保護しました。\n" + "\n".join(changed)
            + "\n編集内容を案件外に退避してから、対象ファイルを元に戻すか移動し、"
            "配布版から同じ操作を再実行してください。.fieldbook 全体は削除しないでください。"
        )
    if remove:
        return {name: None for name in (*managed_names(), MANIFEST)}, {}
    files = installation_files(project)
    recovery = {}
    if not hashes:
        conflicts = []
        enabled = current(project / ".fieldbook/.enabled.json") is not None
        for name, data in files.items():
            if (project / name).is_dir():
                conflicts.append(name)
                continue
            existing = current(project / name)
            if existing is None:
                continue
            if existing == data:
                recovery[name] = "reused"
            elif known_residue(name, existing, data, enabled):
                recovery[name] = "updated"
            else:
                conflicts.append(name)
        if conflicts:
            raise ValueError(
                f"{MANIFEST} がなく、次の既存資材が未編集のFieldbook資材か確認できません。"
                "上書きせずに停止しました。\n"
                + "\n".join(f"  {project / name}" for name in conflicts)
                + "\n内容を確認し、競合する資材だけを案件外に退避して、配布版から init を再実行してください。"
                "記録を含む .fieldbook 全体は削除しないでください。"
            )
    files[MANIFEST] = json.dumps({k: digest(v) for k, v in files.items()}, indent=2).encode()
    return files, recovery


def apply_plan(project, files):
    # Read originals before writing. Restore them if an operation fails.
    originals = {name: current(project / name) for name in files}
    applied = []
    try:
        for name, data in files.items():
            if data == originals[name]:
                continue
            path = project / name
            if current(path) != originals[name]:
                raise ValueError("処理中に変更されました: " + name)
            if data is None:
                path.unlink()
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                write_bytes(path, data)
            applied.append(name)
    except (OSError, ValueError):
        for name in reversed(applied):
            if originals[name] is None:
                (project / name).unlink(missing_ok=True)
            else:
                write_bytes(project / name, originals[name])
        raise
