"""Archive-only consistency checks. A removed binding can leave legitimate historical observations."""

from .archived_fields import FIELDS

LINKS = (
    ("web_growth_measurements", "binding_id user_id", "web_taiko_bindings", "id user_id"),
    ("web_player_goals", "binding_id user_id", "web_taiko_bindings", "id user_id"),
    ("web_data_sync_receipts", "log_id user_id taiko_id", "web_data_sync_logs", "id user_id taiko_id"),
    ("web_taiko_bindings", "manual_account_id", "taiko_manual_accounts", "taiko_id"),
    ("forum_threads", "section_id", "forum_sections", "id"),
    ("forum_posts", "thread_id", "forum_threads", "id"),
    ("forum_posts", "parent_post_id thread_id", "forum_posts", "id thread_id"),
    ("forum_posts", "root_post_id thread_id", "forum_posts", "id thread_id"),
    ("forum_thread_history", "thread_id", "forum_threads", "id"),
    ("chart_difficulty_votes", "chart_id", "ugc_charts", "chart_id"),
    ("chart_tag_votes", "chart_id", "ugc_charts", "chart_id"),
    ("chart_tag_votes", "tag_id", "ugc_tags", "tag_id"),
    ("chart_tips", "chart_id", "ugc_charts", "chart_id"),
    ("chart_tip_helpful", "tip_id", "chart_tips", "tip_id"),
    ("web_beta_events", "participant_id user_id", "web_beta_participants", "id user_id"),
    ("web_beta_feedback", "participant_id user_id", "web_beta_participants", "id user_id"),
)


def links(cur, run):
    result = {}
    accounts = [
        (t, k, "web_user_accounts", "id")
        for t, columns in FIELDS.items()
        for k, kind in columns
        if kind == "user" and t != "web_user_accounts"
    ]
    for t, fields, parent, pk in (*LINKS, *accounts):
        pairs = list(zip(fields.split(), pk.split(), strict=True))
        comparable = " AND ".join(f"c.{a} IS NOT NULL" for a, _ in pairs)
        equal = " AND ".join(f"c.{a}=p.{b}" for a, b in pairs)
        cur.execute(
            f"""SELECT count(*),count(*) FILTER (WHERE {comparable}),
            count(*) FILTER (WHERE {comparable} AND NOT EXISTS (
              SELECT FROM archive.{parent} p WHERE p.run_id=c.run_id AND {equal}))
            FROM archive.{t} c WHERE c.run_id=%s""",
            (run,),
        )
        total, tested, gaps = cur.fetchone()
        result[t + "." + fields.split()[0]] = dict(tested=tested, null_keys=total - tested, unmatched=gaps)
    return result


if __name__ == "__main__":
    from da2.db import laboratory, transaction
    import json
    import sys
    from uuid import UUID

    with laboratory() as conn, transaction(conn, "archive", "loader") as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        run = str(UUID(sys.argv[1]))
        cur.execute("SELECT count(*) FROM archive.partition WHERE run_id=%s AND status='verified'", (run,))
        if cur.fetchone() != (len(FIELDS),):
            raise ValueError("incomplete archive")
        print(json.dumps(links(cur, run), sort_keys=True))
