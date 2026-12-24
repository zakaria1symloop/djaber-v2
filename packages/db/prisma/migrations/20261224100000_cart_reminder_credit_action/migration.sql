-- Owner decision 24/12/2026 (PV-DJABER-01 D4): the reminders sent to a customer who received the recap of an order and went
-- silent are chosen by each shop (0 to 3) and paid in credits; each reminder sent is one debit line of this action.
ALTER TYPE "CreditAction" ADD VALUE IF NOT EXISTS 'cart_reminder';
