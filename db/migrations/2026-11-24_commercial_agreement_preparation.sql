BEGIN;
ALTER TABLE "ProviderCommercialLine"
  ADD COLUMN IF NOT EXISTS "agreementPreparationEnabledAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "agreementPreparationEnabledByUserId" text REFERENCES "User"("id") ON DELETE SET NULL;
COMMIT;
