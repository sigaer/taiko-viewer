# Per-run QA evidence

Updated 2026-12-07 at the user's request: QA has no shared maintenance lock, resource ceilings, resource admission checks or injected Node heap limit. The former scratch/minimum-free/budget CLI options and environment overrides have been removed. The evidence collector does not stop a task for memory, CPU, swap, process count, file size, scratch size, output size or elapsed runtime.

Run `bash scripts/memory/run_qa.sh /absolute/program [args...]`. Each run gets a private directory below `/var/tmp/taiko-qa-vault/runs/qa-<12hex>`. Historical evidence is preserved in place. Direct callers may select one explicit `--vault-root`. Child variables include `QA_RUN_ID`, `QA_RUN_DIR`, `QA_RUN_TMPDIR`, `QA_EVIDENCE_DIR`, `QA_ARTIFACT_MANIFEST`, `TMPDIR`, `PATH` and the `TAIKO_QA_*` aliases. The child environment excludes ambient credentials and does not inject `NODE_OPTIONS`.

Write temporary intermediates below `QA_RUN_TMPDIR` and retained results below `QA_EVIDENCE_DIR`. Output and disk usage are recorded, without quotas. Regular evidence files are fsynced and hashed; `manifest.json` records the result. Each task uses its own systemd service only for child lifecycle management. Cleanup removes only this run's scratch after proving service exit. Invalid directory replacement, evidence links, explicit owner aborts and interruption retain their existing handling. The collector does not record command arguments or environment values.

For an explicit owner abort, invoke `python3 scripts/memory/qa_vault.py --abort-run /var/tmp/taiko-qa-vault/runs/qa-0123456789ab --abort-reason OWNER_REQUEST`. The helper records a durable reason before stopping that exact run. Completed evidence is never rewritten.

Targeted verification: `scripts/memory/tests/test_qa_vault.py`, `test_qa_abort.py` and `qa_wrapper_smoke.py` cover filesystem ownership, evidence retention, absence of resource limits and child cleanup.
