# County handlers

- Assign one subagent per county and reuse its findings. Prefer official APIs. Use NETR Online, Oracle and legacy scripts as leads. Flag blockers and large CSVs early.
- Supported county layouts (both keep identifiers as strings):
  - **Legacy layout (preserved)**: `states/<ST>/<County_Name>/<group>/<hostname>/{prepare,transform}/handler.js`.
  - **Opt-in Manifest v1 layout** (see [docs/manifest-v1-contract.md](docs/manifest-v1-contract.md)): `states/<ST>/<County_Name>/manifest.yaml` with `sources/<source_id>/prepare/handler.js`, `transforms/<transform_id>/handler.js`, and optional `assemblers/<assembler_id>/handler.js`. Legacy group folders may coexist during migration.

## Acquisition order

Apply the following process to every county, for all five groups, when adding or revisiting sources. Test listing, pagination, record retrieval and file downloads separately. Manifest modes (`direct`, `list`, `bulk`) describe how records are selected. Each can use HTTP.

1. **Investigate bulk before individual fetches.** Check official data catalogs, published rolls, CSVs, workbooks, archives and paginated APIs. Inspect the actual columns and records, check dates and rights, and verify completeness against counts and stable keys. For date-listed permits and mortgages, look for date-batched downloads and preserve the original instrument requirement. Document why each available bulk option is suitable or insufficient.
2. **Prefer direct HTTP for every operation.** Inspect links, scripts, forms and network requests for reproducible GET or POST calls. Test relevant headers, cookies, parameters, paging and file links. Verify content and completeness. A 200 status or a rendered search page is insufficient. Prefer working HTTP even when a browser revealed the endpoint.
3. **Try Lightpanda when HTTP fails to deliver usable data.** Diagnose network failures separately. For permitted operations, test the page, session, form or download through to usable evidence. A timeout, unusable response or a missing executable counts as a failed attempt. Record the actual outcome.
4. **Try Camoucat after any Lightpanda failure.** Repeat the same permitted operation and validate the returned evidence. If it also fails, record the exact stopping point. Apply the public-record notice rule below at every step. Stop at access restrictions, unapproved terms or CAPTCHAs. Never use another transport to bypass a restriction.

Prefer a verified bulk feed with equivalent or better coverage. Compare matched records against the individual source for fields, histories, units, geometry and identifier formatting. If the website is richer, keep it and use bulk for early coverage only when both producers share an exact publication identity and verified `publication_priority`. Check same-batch and both arrival orders against a base CAR. Priority selects a whole record. Combine complementary facts in a verified offline assembler when needed. Measure download size, split time and memory before rollout.

This order guides discovery. Configure the verified transport using [supported browser settings](docs/manifest-v1-contract.md#optional-sourcessource_idbrowser). Keep the source fixed at runtime. Diagnose network failures separately from browser requirements. For geoblocks use only the approved Mac Studio proxy when available. Ask for CAPTCHA help and get approval before enabling temporary debugging. Restore settings afterward.

## Public-record notices

Read the notice before continuing. For free public-record searches and local verification, accept routine notices about accuracy, completeness, availability, independent verification or liability for reliance without asking again. This applies across counties and data groups, including repeated sessions. Record the URL, scope and outcome in the acquisition log.

Check for additional obligations whenever the wording changes. Ask only for terms beyond existing authorization, such as indemnification, a waiver of claims, fees or account agreements. Acknowledging a notice does not authorize payment, registration, restricted automation, redistribution or public uploads. Keep operator consent separate from record selectors and honor any narrower limits the user sets.

## Evidence rules

- County, Tax and Sales_History use direct parcel fetch only (no list), or `bulk` where an official county bulk export is split offline. Mortgage and Property_Improvement (permits) list by dates only. Pass each JSONL row byte-for-byte to fetch. Keep operator consent separate from data selection. Never add fallback or alternate sources.
- Keep prepare handlers independent. Never look up another source, seed answers or enrich inputs during prepare.
- Under Manifest v1:
  - **Shared prepared archives**: multiple transforms may consume the same single-source dataset archive unchanged (passthrough, no extra fetch).
  - **Explicit offline county assembly**: complementary sources (or a single bulk file that needs splitting) may be combined only by an explicit offline `assemblers/<assembler_id>/handler.js` declared on a dataset. Multiple sources require an assembler. No network access, no implicit matching of independent CSVs, no fabricated data; preserve identifier strings and capture provenance.
  - **One archive per transform, many transforms per publication**: every transform runs offline from one prepared archive alone (never multi-archive transforms) and feeds exactly one canonical publication group. Many independent transforms may feed the same canonical publication group.
- For legacy handlers, transform offline from that handler's own prepare ZIP alone.
- Mortgage requires the original recorded mortgage or deed of trust. OCR only pages 1–4, including cover sheets. Stop at the last available page for shorter instruments. Extract the actual principal into `loan_amount` and all supported terms. Never substitute indexes, notices, summaries, tax estimates, credit limits or balances. Flag missing or conflicting amounts. Without the instrument, fail clearly.
- **Only `validate` refuses a record.** A transform does not reject a record because a value is missing, unreadable or unusual. Write what the source says, leave an unknown value `null` (never an invented or neighbouring one) and let `elephant-cli validate` decide. A transform fails only when it has no record to write: an error page, a changed format, or the page of another record.
- Every fact and relationship needs evidence. Use only the record's property address. Never substitute a mailing address, jurisdiction or placeholder. Omit unsupported fields and links.

## Verification and PRs

Include an acquisition log in each county PR. For every group give the bulk candidates and field comparison, the actual HTTP result, the Lightpanda and Camoucat results or specific reasons for skipping them, the chosen source and any coverage gaps. Distinguish live verification, archived replay, synthetic tests and untested operations. Record failures without secrets or personal data. A source is not verified just because a handler exists or an offline test passed.

1. **County PRs**: Test five distinct properties per county, starting with recorded mortgages where possible. Test all available groups for the same property and unit. Select known test records outside the handlers. Never pass expected values to them. Run Elephant CLI prepare → (offline assemble when declared) → offline transform with embedded captures → validate ZIP → hash → validate CAR → authorized IPFS upload. Exclude secrets and restricted data.
2. Verify unchanged list inputs. Test normal, missing and conflicting evidence on every source. Reconcile every field, table row and in-scope PDF page with output. Map supported histories, units and relationships. Explain omissions and counts. When using `manifest.yaml`, also run `uv run scripts/validate-states-manifests.py`.
3. Compare linked address CIDs after hashing. For each property, count a match if at least two groups have verified addresses and every available CID agrees, including every loan. Any difference is a mismatch. Ignore missing groups and exclude properties with fewer than two groups. Show full CIDs, differing fields and replays. Report source failures separately.
4. Notify the user when all five sources are confirmed. Open one county-configuration PR per county using the [template](.github/pull_request_template.md), containing only that county's configuration under `states/<ST>/<County_Name>/` (`manifest.yaml`, declared `sources/`, `transforms/`, and optional `assemblers/` handlers, legacy handlers, and valid handler sidecars such as `params.json`). No tests, READMEs or sample data inside `states/`. Rerun affected pipelines and refresh proofs after fixes.
5. **Infrastructure-only PRs** (schemas, docs, validation scripts, tests, CI workflows, templates with **no changes under `states/`** — excluding any county `manifest.yaml`, handler, or other county config edits): use the Infrastructure-only section of the [template](.github/pull_request_template.md) and report actual offline validation commands and results (`scripts/verify-manifest-v1.py`, `scripts/validate-states-manifests.py`, `tests/`).
6. **Offline-only verification disclosure**: Production county PRs retain all live acquisition, five-property, address-CID, and authorized IPFS upload evidence requirements above. Whenever a change is verified offline only (such as an infrastructure-only PR or an explicitly scoped offline check without live acquisition or uploads), state clearly that only offline verification was performed, list the exact offline commands and results, and never fabricate live acquisition results, county counts, CIDs, or IPFS proofs.
