"""Offline Viewer #61 cross-check. No SQL execution, identity merges or persistent join key."""

import argparse
from collections import Counter, defaultdict
from datetime import datetime
import gzip
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets

# Retain only join columns. In particular, ignore password, session and verification secrets.
COLUMNS = {
    "bind": "row_id id qq source",
    "web_taiko_bindings": "id user_id taiko_id source manual_account_id",
    "web_user_qq_bindings": "id user_id qq_number status verified_at",
    "web_taiko_binding_revocations": "operation_id binding_id user_id taiko_id",
    "web_taiko_binding_confirmations": "operation_id binding_id user_id taiko_id source",
    "web_data_sync_receipts": "request_id user_id taiko_id log_id",
    "web_data_sync_logs": "id user_id taiko_id",
    "taiko_manual_accounts": "taiko_id",
    "bind_restore": "qq id",
}
REQUIRED = {"bind", "web_taiko_bindings", "web_user_qq_bindings"}
TOKEN = re.compile(rb"(NULL|-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|'(?:[^'\\]|\\.|'')*')([,)])")
QQ = re.compile(r"(?:onebot_v11:)?([1-9][0-9]{4,14})")


def _decode(token):
    if token == b"NULL":
        return None
    if token.startswith(b"'"):
        token = token[1:-1].replace(b"''", b"'")
        # Do not interpret possibly ambiguous escape sequences in identifiers.
        if b"\\" in token:
            raise ValueError("escaped identity column requires explicit review")
    return token.decode("utf-8")


def _values(line, fields, allowed):
    """Parse the single-line extended INSERT grammar of the archived mysqldumps."""
    pos = 0
    while True:
        if line[pos : pos + 1] != b"(":
            raise ValueError("invalid row")
        pos += 1
        row = {}
        for index, column in enumerate(fields):
            match = TOKEN.match(line, pos)
            if not match or (match[2] == b")") != (index == len(fields) - 1):
                raise ValueError("unsupported value or row width")
            if column in allowed:
                row[column] = _decode(match[1])
            pos = match.end()
        yield row
        if pos == len(line) - 1 and line[pos:] == b";":
            break
        if line[pos : pos + 1] != b",":
            raise ValueError("invalid row delimiter")
        pos += 1


def archived_tables(path, columns=None):
    """Read the allowlisted columns in memory. Never restore an archive to a database."""
    columns = COLUMNS if columns is None else columns
    tables, fields = {}, {}
    completed = False
    with (gzip.open if path.suffix == ".gz" else open)(path, "rb") as stream:
        for line in stream:
            if line.startswith(b"-- Dump completed on "):
                completed = True
                continue
            if completed and line.strip():
                raise ValueError("trailing dump data")
            statement = re.match(rb"(CREATE TABLE|INSERT INTO|REPLACE INTO) `(\w+)`", line)
            if not statement:
                continue
            name = statement[2].decode("ascii")
            if name not in columns:
                continue
            allowed = columns[name].split()
            if statement[1] == b"CREATE TABLE":
                if name in tables:
                    raise ValueError("duplicate source table")
                fields[name], tables[name] = [], []
                for definition in stream:
                    if definition.startswith(b")"):
                        break
                    column = re.match(rb"\s*`(\w+)`", definition)
                    if column:
                        fields[name].append(column[1].decode("ascii"))
                if set(allowed) - set(fields[name]):
                    raise ValueError("missing join fields in " + name)
                continue
            prefix = b"INSERT INTO `" + statement[2] + b"` VALUES "
            inserted = fields.get(name)
            if not line.startswith(prefix):
                # mysqldump omits generated columns via an explicit column list.
                header = re.match(rb"INSERT INTO `\w+` \((`\w+`(?:, *`\w+`)*)\) VALUES ", line)
                if not header or not inserted:
                    raise ValueError("unexpected dump format")
                prefix = header[0]
                names = [k.decode("ascii") for k in re.findall(rb"`(\w+)`", header[1])]
                if len(set(names)) != len(names) or not set(allowed) <= set(names) <= set(inserted):
                    raise ValueError("invalid explicit columns")
                inserted = names
            if not inserted:
                raise ValueError("missing source schema")
            tables[name].extend(_values(line[len(prefix) :].rstrip(), inserted, allowed))
    if not completed:
        raise ValueError("missing dump completion marker")
    return tables


def _verified(row):
    if row["status"] != "active" or not row["verified_at"]:
        return False
    try:
        datetime.strptime(row["verified_at"], "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return False
    return bool(re.fullmatch("[1-9][0-9]{4,14}", row["qq_number"] or ""))


def _taggers():
    seed = secrets.token_bytes(32)

    def tag(namespace, value):
        if not isinstance(value, str) or not value:
            raise ValueError("null, non-string or empty key")
        return hmac.digest(seed, (namespace + "\0" + value).encode(), "sha256").hex()

    def qq(principal):
        matched = QQ.fullmatch(principal or "")
        return tag("qq", matched[1]) if matched else None

    return tag, qq


def _validate(tables, tag):
    if not REQUIRED <= tables.keys():
        raise ValueError("missing required source tables")
    for name in tables:
        if name not in COLUMNS or name == "bind_restore":
            continue
        key = COLUMNS[name].split()[0]
        if len({tag(name, r[key]) for r in tables[name]}) != len(tables[name]):
            raise ValueError("duplicate primary key in " + name)


def _principals(tables, tag, qq):
    bot, web, active, owners = (defaultdict(list) for _ in range(4))
    for row in tables["bind"]:
        bot[tag("source", row["id"])].append((row["source"], qq(row["qq"])))
    legacy_names = set()
    for row in tables["web_taiko_bindings"]:
        # See server/internal/account/legacy-binding.ts. A keyword cannot identify a player.
        if row["source"] == "wahlap" and not re.fullmatch("[0-9]{1,25}", row["taiko_id"]):
            legacy_names.add(tag("source", row["taiko_id"]))
        web[tag("source", row["taiko_id"])].append(
            (
                row["source"],
                tag("user", row["user_id"]),
                tag("binding", row["id"]),
                row["manual_account_id"] is not None,
            )
        )
    for row in tables["web_user_qq_bindings"]:
        if _verified(row):
            user = tag("user", row["user_id"])
            number = qq(row["qq_number"])
            active[user].append(number)
            owners[number].append(user)
    return bot, web, active, owners, legacy_names


def _receipts(tables, tag):
    revoked = {tag("binding", r["binding_id"]) for r in tables.get("web_taiko_binding_revocations", [])}
    confirmations = defaultdict(list)
    for r in tables.get("web_taiko_binding_confirmations", []):
        confirmations[tag("binding", r["binding_id"])].append(
            (tag("source", r["taiko_id"]), tag("user", r["user_id"]), r["source"])
        )
    manual = {tag("source", r["taiko_id"]) for r in tables.get("taiko_manual_accounts", [])}
    logs = {
        tag("log", r["id"]): (tag("source", r["taiko_id"]), tag("user", r["user_id"]))
        for r in tables.get("web_data_sync_logs", [])
    }
    invalid_sync = set()
    for r in tables.get("web_data_sync_receipts", []):
        source = tag("source", r["taiko_id"])
        if not r["log_id"] or logs.get(tag("log", r["log_id"])) != (source, tag("user", r["user_id"])):
            invalid_sync.add(source)
    return revoked, confirmations, manual, invalid_sync


def inspect(tables, historical_bindings=(), *, taggers=None):
    """Classify source evidence only. Never use these results as an access grant."""
    tag, qq = taggers or _taggers()
    _validate(tables, tag)
    bot, web, active, owners, legacy_names = _principals(tables, tag, qq)
    revoked, confirmations, manual, invalid_sync = _receipts(tables, tag)
    old = {(tag("source", r["id"]), qq(r["qq"])) for r in historical_bindings}
    restored = {(tag("source", r["id"]), qq(r["qq"])) for r in tables.get("bind_restore", [])}

    corroborated = set()

    def reason(source):
        if len(web[source]) != 1:
            return "conflict_multiple_viewer_bindings"
        platform, user, binding, is_manual = web[source][0]
        if binding in revoked:
            return "conflict_revoked_binding"
        if any(item != (source, user, platform) for item in confirmations[binding]):
            return "conflict_confirmation"
        if any(kind != platform for kind, _ in bot[source]):
            return "conflict_platform"
        if source in manual or is_manual or platform not in ("wahlap", "hiroba"):
            return "review_manual_or_unknown_platform"
        if source in legacy_names:
            return "review_legacy_keyword"
        if source in invalid_sync:
            return "review_sync_integrity"
        if len(active[user]) == 1 and owners[active[user][0]] == [user]:
            if any(principal == active[user][0] for _, principal in bot[source]):
                corroborated.add(source)
        if len(bot[source]) != 1:
            return "review_multiple_bot_bindings"
        principal = bot[source][0][1]
        if not principal:
            return "review_non_qq_principal"
        if not active[user]:
            return "review_no_verified_qq"
        if len(active[user]) != 1 or owners[active[user][0]] != [user]:
            return "conflict_ambiguous_qq"
        if active[user][0] != principal:
            return "conflict_verified_qq"
        return "verified_at_snapshot"

    shared = bot.keys() & web.keys()
    cases = {source: reason(source) for source in sorted(shared)}
    counts = Counter(cases.values())
    stats = {
        "rows": {t: len(tables[t]) for t in sorted(tables) if t in COLUMNS},
        "missing_tables": sorted(COLUMNS.keys() - tables.keys()),
        "bot_sources": len(bot),
        "viewer_sources": len(web),
        "bot_only": len(bot.keys() - web.keys()),
        "viewer_only": len(web.keys() - bot.keys()),
        "shared_exact": len(shared),
        "reasons": dict(sorted(counts.items())),
        "verified_at_snapshot": counts["verified_at_snapshot"],
        "review": sum(v for k, v in counts.items() if k.startswith("review_")),
        "conflict": sum(v for k, v in counts.items() if k.startswith("conflict_")),
        "sync_gaps": len(invalid_sync) if "web_data_sync_receipts" in tables else None,
        "corroborated_multi_bot": sum(len(bot[s]) > 1 for s in corroborated),
        "history_overlap": sum(any(q and (s, q) in old for _, q in bot[s]) for s in shared),
        "restore_overlap": sum(any(q and (s, q) in restored for _, q in bot[s]) for s in shared),
    }
    return stats, {k: v for k, v in cases.items() if v != "verified_at_snapshot"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--history", type=Path, help="optional offline bind_rows.json")
    parser.add_argument("--exceptions", type=Path, help="new private file for one-run pseudonymous cases")
    args = parser.parse_args()
    with args.archive.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    history_bytes = args.history.read_bytes() if args.history else None
    history = json.loads(history_bytes) if history_bytes is not None else []
    stats, cases = inspect(archived_tables(args.archive), history)
    with args.archive.open("rb") as f:
        if digest != hashlib.file_digest(f, "sha256").hexdigest():
            raise ValueError("archive changed during audit")
    if history_bytes is not None:
        stats["history_sha256"] = hashlib.sha256(history_bytes).hexdigest()
        stats["history_rows"] = len(history)
    if args.exceptions:
        with os.fdopen(os.open(args.exceptions, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
            json.dump({"archive_sha256": digest, "cases": cases}, f, sort_keys=True)
    print(json.dumps({"archive_sha256": digest, **stats}, sort_keys=True))


if __name__ == "__main__":
    main()
