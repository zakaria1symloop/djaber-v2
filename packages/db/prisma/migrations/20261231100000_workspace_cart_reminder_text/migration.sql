-- PV-DJABER-04 point 7 (meeting 24/12/2026, founder approval relayed by Houssem 31/12): the shop writes the text of the reminders
-- sent to a customer who went silent after the order recap (one text for every reminder, in French, Arabic and English). While the
-- platform writes the reminders, it is sent instead of the platform text; empty or missing ⇒ the platform text, as before.
ALTER TABLE "Workspace" ADD COLUMN "cartReminderText" JSONB;
