-- Client row 71 (meeting with Djaber and Zakaria, owner 13/12): a product is checked once, at its creation. The changes of products already
-- validated that still wait in the moderation queue go live, as a change saved from now on does (moderation-hook.service `checkedProducts`).
-- Not touched: a product never validated, and one whose last decision is a refusal, a request for changes or an appeal.
WITH "ready" AS (
  SELECT m."id", m."productId", m."snapshot"
  FROM "Product" p
  JOIN "ModerationItem" m ON m."id" = p."moderationItemId"
  WHERE p."moderationStatus" = 'pending' AND jsonb_typeof(p."approvedSnapshot") = 'object' AND m."type" = 'product' AND m."status" = 'pending'
    AND COALESCE((SELECT d."status"::text FROM "ModerationItem" d WHERE d."productId" = p."id" AND d."type" = 'product' AND d."status" <> 'pending' ORDER BY d."contentVersion" DESC, d."decidedAt" DESC NULLS LAST LIMIT 1), 'approved') IN ('approved', 'auto_approved')
), "decided" AS (
  UPDATE "ModerationItem" m SET "status" = 'auto_approved', "decidedAt" = now() FROM "ready" r WHERE m."id" = r."id" RETURNING m."id"
)
UPDATE "Product" p SET "moderationStatus" = 'approved', "approvedSnapshot" = r."snapshot" FROM "ready" r WHERE p."id" = r."productId";
