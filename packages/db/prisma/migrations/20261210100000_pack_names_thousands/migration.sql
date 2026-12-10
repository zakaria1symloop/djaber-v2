-- UX-154 (QA 07/12): the seeded credit pack names were « 2,000 credits » (US comma) in English and « 2000 رصيد » in Arabic, while
-- French read « 2 000 crédits »; one format everywhere (CLAUDE.md rule 11: « 12 500 »). Only names still in the seeded form are
-- rewritten: a name the admin typed differently is left as it is.
UPDATE "CreditPack"
SET "name" = jsonb_set("name"::jsonb, '{en}', to_jsonb(replace("name"::jsonb->>'en', ',', ' ')))
WHERE "name"::jsonb->>'en' ~ '^[0-9]{1,3}(,[0-9]{3})+ credits$';

UPDATE "CreditPack"
SET "name" = jsonb_set("name"::jsonb, '{ar}', to_jsonb(regexp_replace("name"::jsonb->>'ar', '^([0-9]{1,3})([0-9]{3}) ', '\1 \2 ')))
WHERE "name"::jsonb->>'ar' ~ '^[0-9]{4,6} رصيد$';
