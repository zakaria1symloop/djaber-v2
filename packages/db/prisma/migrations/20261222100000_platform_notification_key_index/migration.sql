-- ADM-PERF-01 (workflow test 22/12/2026): « one platform notification per key » was looked up by scanning every
-- platform notification (JSON path, no index). Under load the lookup, plus one outbox row per platform account, outlived
-- the 5 s transaction of the merchant's own request (product photo upload → 500).
-- The lookup of AdminNotifier.notify uses exactly this expression and this predicate.
CREATE INDEX IF NOT EXISTS "Notification_platform_key_idx"
  ON "Notification" (("data"->>'key'))
  WHERE "type" = 'platform_admin' AND "workspaceId" IS NULL;
