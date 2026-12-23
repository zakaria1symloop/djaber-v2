-- PV-DJABER-03 D6 / D9: the delivery company the customer asked for (office delivery) or the cheapest one (home delivery)
-- is kept on the order as information for the merchant; it never changes the courier the parcel is sent with.
CREATE TYPE "CourierChoiceBy" AS ENUM ('customer', 'merchant', 'cheapest');
ALTER TABLE "Order" ADD COLUMN "preferredCourierId" UUID, ADD COLUMN "preferredCourierBy" "CourierChoiceBy";
ALTER TABLE "Order" ADD CONSTRAINT "Order_preferredCourierId_fkey" FOREIGN KEY ("preferredCourierId") REFERENCES "CourierAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- PV-DJABER-03 D11: a stock movement keeps the purchase price of one unit at the time it was written, so losses and
-- breakage have a value in money. Movements written before stay without a value (no price is guessed for them).
ALTER TABLE "StockMovement" ADD COLUMN "unitCost" INTEGER;
