-- PV-DJABER-02 R5 (CDC §2.3, §6.3.1) + client rows 55 / 88 « طلبات معلقة »: what a customer wanted without a finished order — a phone number left,
-- a product chosen, a product out of stock or short. One open row per conversation; closed by the order, by the team or by the customer's « non ».
CREATE TYPE "UnfinishedOrderReason" AS ENUM ('contact', 'cart', 'out_of_stock');
CREATE TYPE "UnfinishedOrderStatus" AS ENUM ('open', 'ordered', 'dismissed');

CREATE TABLE "UnfinishedOrder" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "workspaceId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "reason" "UnfinishedOrderReason" NOT NULL,
    "status" "UnfinishedOrderStatus" NOT NULL DEFAULT 'open',
    "name" TEXT,
    "phone" TEXT,
    "phone2" TEXT,
    "wilaya" TEXT,
    "commune" TEXT,
    "address" TEXT,
    "items" JSONB NOT NULL DEFAULT '[]',
    "recapShownAt" TIMESTAMP(3),
    "orderId" UUID,
    "closedById" UUID,
    "closedAt" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UnfinishedOrder_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "UnfinishedOrder_workspaceId_status_lastActivityAt_idx" ON "UnfinishedOrder"("workspaceId", "status", "lastActivityAt");
CREATE INDEX "UnfinishedOrder_conversationId_status_idx" ON "UnfinishedOrder"("conversationId", "status");
CREATE INDEX "UnfinishedOrder_workspaceId_phone_idx" ON "UnfinishedOrder"("workspaceId", "phone");
ALTER TABLE "UnfinishedOrder" ADD CONSTRAINT "UnfinishedOrder_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UnfinishedOrder" ADD CONSTRAINT "UnfinishedOrder_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UnfinishedOrder" ADD CONSTRAINT "UnfinishedOrder_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "UnfinishedOrder" ADD CONSTRAINT "UnfinishedOrder_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- the last 30 days: a phone given, a product chosen or a recap shown in a conversation without any order since
INSERT INTO "UnfinishedOrder" ("workspaceId", "conversationId", "reason", "name", "phone", "phone2", "wilaya", "commune", "address", "items", "recapShownAt", "lastActivityAt", "createdAt", "updatedAt")
SELECT c."workspaceId", c."id",
       (CASE WHEN jsonb_array_length(i.items) > 0 OR c."context"->'cart'->>'recapShownAt' IS NOT NULL THEN 'cart' ELSE 'contact' END)::"UnfinishedOrderReason",
       NULLIF(c."context"->'customer'->>'name', ''), NULLIF(regexp_replace(c."context"->'customer'->>'phone', '[^0-9+]', '', 'g'), ''), NULLIF(regexp_replace(c."context"->'customer'->>'phone2', '[^0-9+]', '', 'g'), ''),
       NULLIF(c."context"->'customer'->>'wilaya', ''), NULLIF(c."context"->'customer'->>'commune', ''), NULLIF(c."context"->'customer'->>'address', ''),
       i.items, (NULLIF(c."context"->'cart'->>'recapShownAt', '')::timestamptz AT TIME ZONE 'UTC'), c."lastCustomerMessageAt", c."lastCustomerMessageAt", now()
FROM "Conversation" c
CROSS JOIN LATERAL (
  SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', p."id", 'variantId', v."id", 'name', p."name", 'variantName', v."name", 'quantity', GREATEST(1, COALESCE((x->>'quantity')::numeric, 1))::int, 'missing', false, 'available', NULL)), '[]'::jsonb) AS items
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c."context"->'chosen') = 'array' THEN c."context"->'chosen' ELSE '[]'::jsonb END) x
  JOIN "Product" p ON p."id"::text = x->>'productId' AND p."workspaceId" = c."workspaceId"
  LEFT JOIN "ProductVariant" v ON v."id"::text = x->>'variantId' AND v."productId" = p."id"
) i
WHERE c."deletedAt" IS NULL AND c."lastCustomerMessageAt" >= now() - interval '30 days' AND jsonb_typeof(c."context") = 'object'
  AND (NULLIF(c."context"->'customer'->>'phone', '') IS NOT NULL OR jsonb_array_length(i.items) > 0)
  AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."orderedAt" >= now() - interval '30 days' AND (o."conversationId" = c."id" OR (c."clientId" IS NOT NULL AND o."clientId" = c."clientId")));
