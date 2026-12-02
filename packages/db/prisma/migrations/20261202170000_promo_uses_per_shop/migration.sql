-- « Limite par boutique » of 2 or more: one redemption row per use (was one row per shop and code)
DROP INDEX IF EXISTS "PromoRedemption_promoCodeId_workspaceId_key";
CREATE INDEX "PromoRedemption_promoCodeId_workspaceId_idx" ON "PromoRedemption"("promoCodeId", "workspaceId");
