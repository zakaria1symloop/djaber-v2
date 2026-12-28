-- CreateEnum
CREATE TYPE "StoreKind" AS ENUM ('woocommerce', 'prestashop', 'odoo', 'sage');

-- CreateEnum
CREATE TYPE "StoreConnectionStatus" AS ENUM ('pending', 'active', 'error');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'store_error';

-- CreateTable
CREATE TABLE "StoreConnection" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "workspaceId" UUID NOT NULL,
    "kind" "StoreKind" NOT NULL,
    "name" TEXT NOT NULL,
    "status" "StoreConnectionStatus" NOT NULL DEFAULT 'pending',
    "url" TEXT,
    "sealed" TEXT NOT NULL,
    "options" JSONB NOT NULL DEFAULT '{}',
    "cursor" TEXT,
    "remoteName" TEXT,
    "remoteVersion" TEXT,
    "activatedAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "dirtyAt" TIMESTAMP(3),
    "runningAt" TIMESTAMP(3),
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreLink" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "workspaceId" UUID NOT NULL,
    "connectionId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "externalLabel" TEXT,
    "productId" UUID,
    "variantId" UUID,
    "orderId" UUID,
    "origin" TEXT NOT NULL DEFAULT 'store',
    "hash" TEXT,
    "qty" INTEGER,
    "pendingQty" INTEGER,
    "taken" JSONB NOT NULL DEFAULT '{}',
    "state" TEXT,
    "version" INTEGER,
    "data" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreIssue" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "workspaceId" UUID NOT NULL,
    "connectionId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreSyncRun" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "workspaceId" UUID NOT NULL,
    "connectionId" UUID NOT NULL,
    "trigger" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "counts" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,

    CONSTRAINT "StoreSyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StoreConnection_workspaceId_idx" ON "StoreConnection"("workspaceId");

-- CreateIndex
CREATE INDEX "StoreLink_productId_idx" ON "StoreLink"("productId");

-- CreateIndex
CREATE INDEX "StoreLink_variantId_idx" ON "StoreLink"("variantId");

-- CreateIndex
CREATE INDEX "StoreLink_orderId_idx" ON "StoreLink"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreLink_connectionId_kind_externalId_key" ON "StoreLink"("connectionId", "kind", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreLink_connectionId_orderId_key" ON "StoreLink"("connectionId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreIssue_connectionId_kind_ref_key" ON "StoreIssue"("connectionId", "kind", "ref");

-- CreateIndex
CREATE INDEX "StoreSyncRun_connectionId_startedAt_idx" ON "StoreSyncRun"("connectionId", "startedAt");

-- AddForeignKey
ALTER TABLE "StoreConnection" ADD CONSTRAINT "StoreConnection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreLink" ADD CONSTRAINT "StoreLink_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "StoreConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreLink" ADD CONSTRAINT "StoreLink_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreLink" ADD CONSTRAINT "StoreLink_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreLink" ADD CONSTRAINT "StoreLink_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreIssue" ADD CONSTRAINT "StoreIssue_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "StoreConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreSyncRun" ADD CONSTRAINT "StoreSyncRun_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "StoreConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- the plans that carry Google Sheets carry the shop / ERP connections too (the back office can change it plan by plan)
UPDATE "Plan" SET "features" = array_append("features", 'store_connectors') WHERE 'google_sheets' = ANY("features") AND NOT ('store_connectors' = ANY("features"));
