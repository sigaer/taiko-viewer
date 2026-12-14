"""Allowlisted historical business columns. No credential, session secret, profile or free-text content."""

# namespace suffixes produce non-reversible per-snapshot handles, i denotes a checked integer.
GROUPS = {
    "Identity": {
        "web_user_accounts": "id:user email_verified:i created_at updated_at",
        "bind": "row_id:i qq:qq id:source visible:i slot_index:i is_current:i source created_at",
        "bind_restore": "qq:qq id:source",
        "web_taiko_bindings": "id:binding user_id:user taiko_id:source source manual_account_id:source is_current:i created_at updated_at",
        "web_user_qq_bindings": "id:i user_id:user qq_number:qq status verified_at created_at updated_at",
        "web_taiko_binding_confirmations": "operation_id:operation user_id:user binding_id:binding taiko_id:source source created_at",
        "web_taiko_binding_revocations": "operation_id:operation user_id:user binding_id:binding taiko_id:source source remaining_count:i created_at",
        "taiko_manual_accounts": "taiko_id:source created_at updated_at",
    },
    "Product": {
        "web_data_sync_logs": "id:log user_id:user taiko_id:source status original_bytes:i compressed_bytes:i created_at updated_at",
        "web_data_sync_receipts": "request_id:request user_id:user taiko_id:source log_id:log created_at",
        "web_growth_measurements": "id:i user_id:user binding_id:binding score_revision measurement_version:i algorithm_version model_revision rating focus sample_count:i availability_state captured_at created_at",
        "web_player_goals": "id:i user_id:user binding_id:binding song_id:i difficulty_type:i goal_type source source_mode source_rank:i source_revision source_generated_at status baseline_version:i created_at updated_at cancelled_at completed_at",
    },
    "Community": {
        "forum_sections": "id:i slug sort_order:i created_at updated_at",
        "forum_threads": "id:i section_id:i author_user_id:user thread_type status is_pinned:i is_featured:i is_locked:i view_count:i like_count:i reply_count:i created_at updated_at",
        "forum_posts": "id:i thread_id:i author_user_id:user parent_post_id:i root_post_id:i floor_no:i status like_count:i created_at updated_at",
        "forum_thread_history": "id:i thread_id:i user_id:user viewed_at",
        "forum_user_profiles": "user_id:user role reputation:i record_history_enabled:i created_at updated_at",
        "forum_feedback": "id:i user_id:user platform created_at",
    },
    "UGC": {
        "ugc_charts": "chart_id:i song_id:i difficulty_code:i catalog_revision status created_at updated_at",
        "ugc_tags": "tag_id:i slug status sort_order:i created_at updated_at",
        "chart_difficulty_votes": "chart_id:i user_id:user value:i verified_play:i created_at updated_at",
        "chart_tag_votes": "chart_id:i tag_id:i user_id:user verified_play:i created_at updated_at",
        "chart_tips": "tip_id:i chart_id:i author_user_id:user status verified_play:i created_at updated_at deleted_at",
        "chart_tip_helpful": "tip_id:i user_id:user created_at",
    },
    "Annual": {
        "web_beta_participants": "id:participant user_id:user invite_id:invite cohort hint_level:i created_at analysis_excluded:i",
        "web_beta_events": "event_id:event participant_id:participant user_id:user invite_id:invite session_id:session event_name occurred_at algorithm_version",
        "web_beta_feedback": "id:feedback participant_id:participant user_id:user kind category created_at",
    },
    "Admin": {
        "web_admin_action_logs": "id:i actor_type actor_id:actor source target_type target_key:target action created_at"
    },
}
FIELDS = {
    table: [item.partition(":")[::2] for item in spec.split()]
    for group in GROUPS.values()
    for table, spec in group.items()
}
