-- Owner decision 22/12/2026: Slick-Pay replaces Chargily Pay as the platform's card gateway (CIB / Edahabia through SATIM).
-- Chargily rows stay as they are (history); new payments, subscriptions and webhook events carry `slickpay`.
ALTER TYPE "BillingProvider" ADD VALUE IF NOT EXISTS 'slickpay';
ALTER TYPE "BillingPaymentProvider" ADD VALUE IF NOT EXISTS 'slickpay';
ALTER TYPE "InboundProvider" ADD VALUE IF NOT EXISTS 'slickpay';
ALTER TABLE "OrderPayment" ALTER COLUMN "provider" SET DEFAULT 'slickpay';
