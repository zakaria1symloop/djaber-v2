-- PV-DJABER-04 point 3 (meeting 24/12/2026): a customer who rates a delivered order 4 or 5 is invited to review the merchant's
-- page — a text the merchant writes for each page (500 characters at most) and a link button to the page, switched on per page.
-- Off by default: every page already connected keeps sending the thank-you alone.
ALTER TABLE "Channel" ADD COLUMN "reviewInviteEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "reviewInviteText" TEXT;
