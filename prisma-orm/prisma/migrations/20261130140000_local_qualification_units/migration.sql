-- Paikallisesti tarjottavat tutkinnon osat: units and their osaamiset created in OSSI.
-- They use negative ids, so they never collide with ePerusteet ids.
ALTER TABLE "qualification_units" ADD COLUMN "is_local" BOOLEAN NOT NULL DEFAULT false;
