BEGIN;
CREATE TABLE "CommercialAgreementSignerAuthorization" (
  "id" text PRIMARY KEY,
  "providerId" text NOT NULL REFERENCES "Provider"("id"),
  "signerUserId" text NOT NULL REFERENCES "User"("id"),
  "documentId" text NOT NULL REFERENCES "ProviderDocument"("id"),
  "documentHash" text NOT NULL,
  "kind" text NOT NULL,
  "reviewedByUserId" text NOT NULL REFERENCES "User"("id"),
  "reviewReference" text NOT NULL,
  "validUntil" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "revokedAt" timestamptz,
  "revokedByUserId" text REFERENCES "User"("id"),
  CONSTRAINT "CommercialAgreementSignerAuthorization_kind_check" CHECK ("kind" IN ('personal_holder','entity_representative')),
  CONSTRAINT "CommercialAgreementSignerAuthorization_validity_check" CHECK ("validUntil" > "createdAt"),
  CONSTRAINT "CommercialAgreementSignerAuthorization_revocation_check" CHECK (("revokedAt" IS NULL) = ("revokedByUserId" IS NULL))
);
CREATE INDEX "CommercialAgreementSignerAuthorization_provider_idx" ON "CommercialAgreementSignerAuthorization" ("providerId", "signerUserId");
CREATE FUNCTION protect_commercial_signer_authorization() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'signer_authorization_history_required'; END IF;
 IF OLD."revokedAt" IS NOT NULL OR NEW."revokedAt" IS NULL OR NEW."revokedByUserId" IS NULL
   OR (to_jsonb(NEW) - 'revokedAt' - 'revokedByUserId') IS DISTINCT FROM (to_jsonb(OLD) - 'revokedAt' - 'revokedByUserId')
 THEN RAISE EXCEPTION 'signer_authorization_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAgreementSignerAuthorization_immutable" BEFORE UPDATE OR DELETE ON "CommercialAgreementSignerAuthorization"
 FOR EACH ROW EXECUTE FUNCTION protect_commercial_signer_authorization();
ALTER TABLE "CommercialAgreementSignerAuthorization" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CommercialAgreementSignerAuthorization" FROM PUBLIC;
CREATE FUNCTION protect_standard_agreement_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD."termsJson"->'standardSource' IS NOT NULL AND (
   NEW."termsJson" IS DISTINCT FROM OLD."termsJson" OR NEW."termsHash" IS DISTINCT FROM OLD."termsHash"
   OR NEW."authorizedSignerUserId" IS DISTINCT FROM OLD."authorizedSignerUserId"
   OR NEW."representationReference" IS DISTINCT FROM OLD."representationReference"
 ) THEN RAISE EXCEPTION 'standard_agreement_snapshot_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ProviderCommercialAgreement_standard_snapshot" BEFORE UPDATE ON "ProviderCommercialAgreement"
 FOR EACH ROW EXECUTE FUNCTION protect_standard_agreement_snapshot();
COMMIT;
