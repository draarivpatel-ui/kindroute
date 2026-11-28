# Security policy

## Reporting a vulnerability

Use the private GitHub Security Advisory form at [Report a vulnerability](https://github.com/draarivpatel-ui/kindroute/security/advisories/new). Do not open a public issue, pull request or discussion with exploit details.

Use synthetic neighborhoods, synthetic people and synthetic volunteer data in reports. Never include real addresses, real community members, real volunteer cards or private location data.

## Supported versions

| Version | Status |
| --- | --- |
| Latest `main` | Supported |
| Older snapshots | Unsupported |

KindRoute is an offline browser dispatch instrument and algorithmic routing engine. Security fixes are applied to the latest public source snapshot.

## Scope

In scope:

- DOM cross-site scripting through scenario names, resident or volunteer fields, route proofs, briefs or bookmark fragments.
- Cryptographic misuse in volunteer-card encryption, signing, verification, QR generation or tamper detection.
- Formula injection or delimiter confusion in JSON, CSV or Markdown exports.
- Service-worker cache scope escapes, unexpected network requests or offline behavior that crosses an origin boundary.
- Routing, matching or accessibility logic that accepts hostile object keys, prototype pollution or unbounded input outside documented validation limits.

Out of scope:

- Decisions made by a human operator after reading the planner output.
- The documented use of synthetic demonstration data rather than live dispatch data.
- Browser, operating-system or QR reader vulnerabilities outside this repository.
- Physical safety, safeguarding or emergency-response policy outside the software.

## Coordinated disclosure

- Acknowledgment target: within 3 business days.
- Initial triage target: within 14 calendar days.
- Fix or mitigation target: within 90 calendar days for confirmed reports, adjusted by mutual agreement when exploitation or user risk requires a different date.

Please allow coordinated disclosure before publishing exploit details. Fixed versions will be listed here with their advisory links.
