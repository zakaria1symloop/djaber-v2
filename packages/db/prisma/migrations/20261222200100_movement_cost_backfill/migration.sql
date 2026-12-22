-- PV-DJABER-03 D11 (data only, no structural change): the stock movements written before `StockMovement.unitCost` existed
-- take the purchase price their product has today — the variant's own cost price, else the product's (the cost the stock
-- valuation uses) — so the journal shows a value for the past losses and breakage too. The price of the time is not kept
-- anywhere: today's price is the assumption (docs/implementation/assumptions-log.md, 2026-12-22). A movement of a product
-- without a purchase price stays without a value. Safe to run twice: only rows still NULL are written.
UPDATE "StockMovement" m
SET "unitCost" = COALESCE((SELECT v."costPrice" FROM "ProductVariant" v WHERE v."id" = m."variantId"), p."costPrice")
FROM "Product" p
WHERE p."id" = m."productId"
  AND m."unitCost" IS NULL
  AND COALESCE((SELECT v."costPrice" FROM "ProductVariant" v WHERE v."id" = m."variantId"), p."costPrice") IS NOT NULL;
