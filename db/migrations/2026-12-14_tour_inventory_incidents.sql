BEGIN;
CREATE TABLE "TourInventoryIncident" (
  "variantId" text NOT NULL REFERENCES "Variant"("id"),
  "departureDate" date NOT NULL,
  "attempts" integer NOT NULL DEFAULT 1 CHECK ("attempts" > 0),
  "lastSeenAt" timestamptz NOT NULL DEFAULT now(),
);
ALTER TABLE "TourInventoryIncident" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "TourInventoryIncident" FROM PUBLIC;
CREATE UNIQUE INDEX "TourInventoryIncident_variantId_departureDate_unique"
  ON "TourInventoryIncident"("variantId", "departureDate");
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON "TourInventoryIncident" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
COMMIT;
