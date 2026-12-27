CREATE TABLE "TourServiceEvent" (
	"id" text PRIMARY KEY,
	"bookingId" text NOT NULL,
	"providerId" text NOT NULL,
	"actorUserId" text NOT NULL,
	"kind" text NOT NULL,
	"departureId" text NOT NULL,
	"serviceAt" timestamp with time zone NOT NULL,
	"assignedGuideIds" jsonb NOT NULL,
	"createdAt" timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE "TourServiceEvent"
	ADD CONSTRAINT "TourServiceEvent_bookingId_fk"
	FOREIGN KEY ("bookingId")
	REFERENCES "Booking" ("id")
;

ALTER TABLE "TourServiceEvent"
	ADD CONSTRAINT "TourServiceEvent_providerId_fk"
	FOREIGN KEY ("providerId")
	REFERENCES "Provider" ("id")
;

ALTER TABLE "TourServiceEvent"
	ADD CONSTRAINT "TourServiceEvent_actorUserId_fk"
	FOREIGN KEY ("actorUserId")
	REFERENCES "User" ("id")
;

CREATE UNIQUE INDEX "TourServiceEvent_booking_kind_unique" ON "TourServiceEvent" ("bookingId", "kind");

CREATE INDEX "TourServiceEvent_provider_service_idx" ON "TourServiceEvent" ("providerId", "serviceAt");

ALTER TABLE "TourServiceEvent" ADD CONSTRAINT "TourServiceEvent_kind_check" CHECK ("kind" IN ('reported', 'confirmed', 'disputed'));


ALTER TABLE "TourServiceEvent" ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION fastt_preserve_tour_service_event() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'tour_service_event_immutable';
END $$;
CREATE TRIGGER "TourServiceEvent_preserve" BEFORE UPDATE OR DELETE ON "TourServiceEvent"
FOR EACH ROW EXECUTE FUNCTION fastt_preserve_tour_service_event();
REVOKE ALL ON "TourServiceEvent" FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF EXISTS (SELECT FROM pg_roles WHERE rolname=role_name) THEN
   EXECUTE format('REVOKE ALL ON "TourServiceEvent" FROM %I',role_name);
  END IF;
 END LOOP;
END $$;
