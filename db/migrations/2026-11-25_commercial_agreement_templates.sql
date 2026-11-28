BEGIN;
CREATE TABLE "CommercialAgreementTemplate" (
  "id" text PRIMARY KEY,
  "key" text NOT NULL,
  "version" integer NOT NULL,
  "revision" integer NOT NULL DEFAULT 1,
  "status" text NOT NULL DEFAULT 'draft',
  "payloadJson" jsonb NOT NULL,
  "createdByUserId" text NOT NULL REFERENCES "User"("id"),
  "updatedByUserId" text NOT NULL REFERENCES "User"("id"),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "CommercialAgreementTemplate_version_check" CHECK ("version" > 0 AND "revision" > 0),
  CONSTRAINT "CommercialAgreementTemplate_status_check" CHECK ("status" IN ('draft','published','retired')),
  CONSTRAINT "CommercialAgreementTemplate_payload_check" CHECK (COALESCE(
    jsonb_typeof("payloadJson") = 'object' AND "payloadJson"->>'key' = "key"
    AND ("payloadJson"->>'version')::integer = "version"
    AND "payloadJson"->>'status' = "status", false))
);
CREATE UNIQUE INDEX "CommercialAgreementTemplate_version_unique" ON "CommercialAgreementTemplate" ("key", "version");
CREATE INDEX "CommercialAgreementTemplate_status_idx" ON "CommercialAgreementTemplate" ("status");
CREATE FUNCTION protect_commercial_agreement_template() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'commercial_template_history_required';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."key" IS DISTINCT FROM OLD."key"
    OR NEW."version" IS DISTINCT FROM OLD."version"
    OR NEW."createdByUserId" IS DISTINCT FROM OLD."createdByUserId"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR NEW."revision" <> OLD."revision" + 1 THEN
    RAISE EXCEPTION 'commercial_template_revision_conflict';
  END IF;
  IF OLD."status" = 'retired' OR (OLD."status" = 'published' AND (
    NEW."status" <> 'retired' OR (NEW."payloadJson" - 'status') IS DISTINCT FROM (OLD."payloadJson" - 'status')
  )) THEN
    RAISE EXCEPTION 'commercial_template_immutable';
  END IF;
  IF OLD."status" = 'draft' AND NEW."status" = 'retired' THEN
    RAISE EXCEPTION 'commercial_template_invalid_transition';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialAgreementTemplate_immutable" BEFORE UPDATE OR DELETE ON "CommercialAgreementTemplate"
  FOR EACH ROW EXECUTE FUNCTION protect_commercial_agreement_template();
ALTER TABLE "CommercialAgreementTemplate" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CommercialAgreementTemplate" FROM PUBLIC;
COMMIT;
