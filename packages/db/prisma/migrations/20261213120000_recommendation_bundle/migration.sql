-- PV-DJABER-02 R8 (CDC §6.6.1 « pack à prix réduit » au récapitulatif): a pack = two products ordered together, `discount` DA off the order
ALTER TYPE "RecommendationType" ADD VALUE 'bundle';
ALTER TABLE "Recommendation" ADD COLUMN "discount" INTEGER;
