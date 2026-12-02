Status: accepted
Document type: decision
Owner: adm1n (Finance decision, Tours Operations and Engineering rollout)
Last verified: 2026-11-30
Scope: Approve versioned provider commercial agreements as a pre-launch exception, merged disabled by default without a parallel booking or payment path
Source of truth: `docs/domains/tours/commercial-terms.md` and the existing Provider → Hold → Booking spine
Related code/tests: `src/modules/financial/commercial-agreement-rollout.ts`, `src/modules/booking/infrastructure/repositories/BookingFromHoldRepository.ts`, `tests/unit/commercial-agreement-rollout.test.ts`, `tests/unit/commercial-agreement-disabled.test.ts`, `tests/integration/tour-booking-e2e.test.ts`
Review trigger: Production migration or activation, first customer launch, ownership change or change to contract/booking scope

# ADR 0007 — Provider commercial agreement

## Status

Accepted with a narrowly scoped pre-launch exception. On 2026-10-25 the project owner explicitly approved the exception in the project conversation ("Yes aprove"), after reviewing the recommendation to merge code disabled by default, and named `adm1n` as the Finance, Tours Operations and Engineering decision/rollout owner. This authorizes integrating the additive implementation with `FASTT_TOUR_AGREEMENT_MODE=off` by default. It does not authorize executing production migrations now, enabling enforcement, accepting agreements on behalf of providers, ratifying commercial policies or moving money. Migration and activation remain separately scheduled operations under the runbook.

## Context

The Tours commercial-terms contract describes an agreement by provider, line, version and effective period. `ProviderCommercialLine` records the provider's declared collection model, but it does not preserve offered terms, the reviewed signer, acceptance of an exact version or an agreement reference on the booking snapshot. The existing booking spine remains Product → Variant → RatePlan → DailyInventory → Hold → Booking.

The decision is whether the agreement lifecycle needs durable, immutable persistence before the product relies on it to authorize publication or booking. An account role alone must not be treated as legal authority to accept terms. A provider agreement is also distinct from the general commercial policy approvals and does not, by itself, authorize Fastt to collect, hold, refund or settle money.

## Decision

Use a provider-scoped, Tours-line agreement with immutable versions and explicit request, offer, acceptance and withdrawal states. When enforcement is enabled for an approved cohort, reference the exact accepted version in the hold and booking snapshot while continuing to use the existing inventory and booking spine. The signer must be identified and reviewed before an offer is issued; acceptance must match the offered terms version.

The approved integration is a dark deployment, not an operational release. Keep agreement approval separate from general policy ratification and from live-money capability. Production schema application, provider preparation and cohort activation must follow the separate runbook gates.

## Evidence gate

The original volume/incident gate remains unmet as an empirical claim. The project owner's explicit approval waives those two prerequisites only for this pre-launch contractual-correctness decision; it does not assert that a metric or incident exists. The structural justification and responsible owner are recorded below. Other deferred Tours capabilities retain the original gate.

| Evidence | Required entry |
| --- | --- |
| Volume | A query or dashboard with the number of affected Tours providers/bookings over at least 30 days, the observation window and the owner of the measurement. |
| Incident | A dated operations incident or ticket demonstrating material risk or failure caused by the absence of versioned terms and acceptance evidence. |
| Status quo failure | Why `ProviderCommercialLine` plus the current booking snapshot cannot satisfy the contract, audit and dispute requirements without versioned agreement persistence. |
| Owner | `adm1n`, named by the project owner on 2026-10-25 for Finance, Tours Operations and Engineering rollout. This assignment does not substitute independent commercial-policy approvers or provider signers. |

Do not substitute a projected launch, test fixture or implementation for measured volume or an incident. This exception must not be cited as empirical evidence or reused to authorize unrelated tables.

## Accepted pre-launch exception

The project owner reports a pre-launch project without customers. This is a reported context, not a measured 30-day window. No operational incident is claimed. The approved exception applies only to ADR 0007, not to deferred guide, departure-instance or channel tables.

The justification is contractual correctness rather than scale: `ProviderCommercialLine` records a collection declaration, while the current booking snapshot records guest pricing and conditions. Neither represents an offered agreement, its reviewed signer, acceptance of an exact immutable version or a separately auditable agreement history. Storing mutable terms in the declaration would conflate declaration and acceptance; storing them only on a booking would not represent the pre-booking offer/acceptance lifecycle. This is a structural finding from the current schema and code, not a claim about observed disputes or legal sufficiency.

The approved exception allows additive persistence definitions and dark-deployed code. Mandatory controls are:

- Default `FASTT_TOUR_AGREEMENT_MODE=off`: no agreement-table reads, writes or new booking/publication requirement.
- `prepare` requires a nonempty approval reference and an explicit provider allowlist. It exposes agreement workflows without gating sales. Wildcard cohorts are rejected.
- Preparation may also be granted per Tours commercial line through the administrative UI in an approved `prepare` deployment. The project owner authorized this persistent administrative workflow on 2026-11-24. The grant stores its timestamp and administrator, requires scoped financial permission, recent MFA, explicit confirmation and transactional audit, and never extends the independent enforcement cohort. The environment-level `off` switch remains authoritative. Legacy environment allowlists remain compatible.
- `enforce` applies only to that approved cohort after migrations, real acceptance and certification. Existing holds without an agreement snapshot retain their original terms and normal expiry; historical bookings are never rewritten.
- The environment switch is not a substitute for ADR approval, schema verification or policy ratification. Missing schema in an enabled environment is an operational error, never inferred acceptance.
- Rollback returns to `off`, retains agreement/booking evidence and does not drop tables or alter historical terms.
- No automatic migration, fictional acceptance backfill, money movement or relaxation of independent commercial approvals is authorized.

The repeatable activation and rollback sequence is maintained in [the commercial activation runbook](../../onboarding/phase-4-policy-activation.md#transición-del-acuerdo-versionado). The project owner's approval establishes this decision; implementation tests establish only the technical behavior exercised in their stated environment.

## Schema sketch

### Standard self-service

Use reusable templates for Tours, Bolivia, Spanish and direct supplier collection; contract
country does not expand operational admission. Explicit economics require commercial approval.
The domain contract is `src/modules/financial/domain/commercial-agreement-template.ts`.

Template edits use optimistic revisions and transactional audit. Three area approvals bind the
exact revision/hash; publication rejects overlapping coverage. Published content, retired history
and signer evidence remain immutable. Account membership is not signing authority.

An external representative may confirm agreements-only access without joining the operational
team. Reuse `ProviderInvitation` with the dedicated `agreement_signer` purpose: scoped Admin
review permission and MFA prepare the link; the matching authenticated account explicitly
confirms it with explicit consent, without MFA at this access-confirmation step. This path never
inserts `ProviderUser`, sends team mail or grants business
permissions. The generic team-accept command rejects that purpose. Pending, expired or canceled
links cannot establish signing access. Admin can revoke a link with MFA and audit; history stays.
The confirmed link and the independent, document-backed signing authorization are separate
requirements. `/agreements` exposes only that account's providers and exact standard proposals;
acceptance still revalidates authority, identity, template and scope, not profile-edit rights.
For the current beta, the project owner requires provider flows to use their authenticated session
without mandatory MFA. Administrative review, publication and security actions retain MFA even
when the same account can also act as a provider. No account-specific exemptions or factor deletion
are involved; acceptance audit records `provider_session`, never a fabricated MFA verification.
No schema migration or operational rollout is implied by this access path.

Publication and new bookings evaluate current agreement validity independently from operational
policy evidence. Confirmation derives agreement applicability from the persisted, validated hold
snapshot: a hold without an agreement snapshot does not acquire that requirement retroactively.
This exception affects only the agreement check, never operational evidence, availability or
ownership. Holds with an agreement snapshot still revalidate their exact contract before booking.
Tests: `tests/unit/commercial-agreement-enforcement.test.ts` runs the policy control explicitly
enabled; `tests/integration/tour-booking-e2e.test.ts` covers persisted snapshots and changed identity.

Supplier agreement pages first read the applicable published common template, without requiring
an individual proposal or representative nomination for existing business members. Drafts never
appear as offered terms. Read-only selection respects scope, dates, conflicts and rollout; viewing
does not generate a snapshot or record acceptance. Missing publication is explicitly Fastt's task.

Generation retains template and reviewed signer provenance in the existing terms JSON, reuses
retries and creates no routine manual case. `requested` distinguishes manual intake from a prepared
snapshot through provenance; neither is acceptance. Offer and acceptance revalidate evidence,
identity, scope and dates. Acceptance requires explicit consent and an authenticated provider session, never auto-submit
on return. Commands live under `src/modules/financial/infrastructure/repositories/`.

The supplier page `/provider/settings/commercial-agreement` preserves old payment links. Its
read-only diagnosis separates disabled rollout, missing coverage, verification, signer and legacy
transition; disabled is not empty, and accepted is not necessarily active. Opening it makes no offer.
Admin separates templates, agreements and signers. Existing cohorts and deployment flags remain
authoritative; rollout operations are in the linked runbook, not implicit in UI or tests.

Full journey closure still requires legacy-request transition, signer linkage integrated into
verification and desktop/mobile end-to-end certification. Technical schemas and synthetic evidence
are not approved commercial terms or operational activation.

`ProviderCommercialAgreement` holds one version per provider and line, with request/offer/acceptance metadata, immutable terms and hashes, reviewed signer and representation reference, and an optional link to the related compliance case. Foreign keys are:

- `providerId` → `Provider.id`.
- `requestedByUserId`, `offeredByUserId`, `acceptedByUserId` and `authorizedSignerUserId` → `User.id`.
- `caseId` → `ComplianceCase.id`.
- `Hold` and `Booking` continue to use the existing booking spine; any agreement reference or terms snapshot must be additive and must not create a parallel reservation path.

The canonical Drizzle schema and incremental migrations define status/acceptance constraints, unique version and pending-proposal indexes, an immutability trigger and RLS. Their isolated PostgreSQL tests do not certify a production deployment; verify these controls again on the target database before enabling `prepare`.

## Non-goals

- Enabling live collection, custody, refunds, commission charging or payouts.
- Treating provider owner/admin roles as proof of legal signing authority.
- Replacing general commercial-policy approvals or compliance requirements.
- Introducing a Tours-specific booking or inventory path.

## Consequences

- The implementation includes incremental migrations, canonical Drizzle schema, authorization and immutability tests, and hold/booking snapshot coverage. Production application remains a separate operation.
- Publication and booking gates may consume an accepted agreement version only after policy and operational review; an offer or request is not acceptance.
- A revised agreement creates a new version and cannot rewrite the terms attached to historical bookings.
- The feature remains unavailable for live-money execution unless its separate approvals and infrastructure gates are satisfied.
