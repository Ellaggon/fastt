BEGIN;
CREATE TABLE "CommercialAgreementTemplateApproval" (
 "id" text PRIMARY KEY,
 "templateId" text NOT NULL REFERENCES "CommercialAgreementTemplate"("id"),
 "revision" integer NOT NULL,
 "area" text NOT NULL,
 "payloadHash" text NOT NULL,
 "actorUserId" text NOT NULL REFERENCES "User"("id"),
 "reference" text NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT "CommercialAgreementTemplateApproval_area_check" CHECK ("area" IN ('policy','finance','tour_operations')),
 CONSTRAINT "CommercialAgreementTemplateApproval_revision_check" CHECK ("revision" > 0)
);
CREATE UNIQUE INDEX "CommercialAgreementTemplateApproval_area_unique" ON "CommercialAgreementTemplateApproval" ("templateId", "revision", "area");
CREATE FUNCTION protect_agreement_template_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'agreement_template_approval_immutable'; END $$;
CREATE TRIGGER "CommercialAgreementTemplateApproval_immutable" BEFORE UPDATE OR DELETE ON "CommercialAgreementTemplateApproval"
 FOR EACH ROW EXECUTE FUNCTION protect_agreement_template_approval();
ALTER TABLE "CommercialAgreementTemplateApproval" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CommercialAgreementTemplateApproval" FROM PUBLIC;
COMMIT;
