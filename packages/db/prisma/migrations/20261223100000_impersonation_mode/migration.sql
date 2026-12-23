-- Back office V3 (docs/specs/15-back-office-v3.md §4): an administrator session inside a shop is either `read`
-- (as before: nothing is changed) or `write` (the administrator acts as the shop's owner, every action logged).
CREATE TYPE "ImpersonationMode" AS ENUM ('read', 'write');
ALTER TABLE "ImpersonationSession" ADD COLUMN "mode" "ImpersonationMode" NOT NULL DEFAULT 'read';
