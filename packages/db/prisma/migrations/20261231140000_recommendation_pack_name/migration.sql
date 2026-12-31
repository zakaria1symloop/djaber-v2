-- PV-DJABER-02 R8 retest (Houssem 31/12/2026, founder approval relayed by Houssem): a pack can carry its own name, typed by the merchant
-- (« Pack Été »). Empty ⇒ the pack is named by its two products (« Robe + Ceinture »), as before. Bundle rules only.
ALTER TABLE "Recommendation" ADD COLUMN "name" TEXT;
