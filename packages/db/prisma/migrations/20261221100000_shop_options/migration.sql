-- Shop options (owner decision of 21/12/2026): the points where a shop may want another behaviour are choices of the shop
-- (stock exit on reserved units, rows of « Commandes non finalisées », delay sentence, count of suggestions, pack offer,
-- out-of-stock products in the AI's list, « Expédiée » at parcel creation or pickup, scope of the automatic send).
-- An empty object reads as the defaults (packages/shared `completeShopOptions`).
ALTER TABLE "Workspace" ADD COLUMN "options" JSONB NOT NULL DEFAULT '{}';
