-- PV-DJABER-02 D5 (CDC §12.1, §2.3): the customer's review after delivery (1 to 5), asked inside Meta's 24 h window or at the next message
ALTER TABLE "Order" ADD COLUMN "reviewRating" INTEGER;
ALTER TABLE "Order" ADD COLUMN "reviewAskedAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN "reviewPendingAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN "reviewAnsweredAt" TIMESTAMP(3);
CREATE INDEX "Order_workspaceId_reviewAnsweredAt_idx" ON "Order"("workspaceId", "reviewAnsweredAt");
