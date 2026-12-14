BEGIN;
CREATE TABLE "ProviderSupportTriage" (
  "requestId" text PRIMARY KEY REFERENCES "ProviderSupportRequest"("id"),
  "priority" text NOT NULL DEFAULT 'normal' CHECK ("priority" IN ('normal','high','urgent')),
  "assigneeUserId" text REFERENCES "User"("id"),
  "bookingId" text REFERENCES "Booking"("id"),
  "revision" integer NOT NULL DEFAULT 0 CHECK ("revision" >= 0),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE "ProviderSupportTriageEvent" (
  "id" text PRIMARY KEY,
  "requestId" text NOT NULL REFERENCES "ProviderSupportRequest"("id"),
  "actorUserId" text NOT NULL REFERENCES "User"("id"),
  "requestKey" text NOT NULL,
  "command" jsonb NOT NULL,
  "before" jsonb NOT NULL,
  "after" jsonb NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("requestId", "requestKey")
);
CREATE INDEX "ProviderSupportTriage_assignee_priority_idx" ON "ProviderSupportTriage"("assigneeUserId", "priority");
ALTER TABLE "ProviderSupportTriage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderSupportTriageEvent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ProviderSupportTriage", "ProviderSupportTriageEvent" FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON "ProviderSupportTriage", "ProviderSupportTriageEvent" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
COMMIT;
