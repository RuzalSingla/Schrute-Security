# Schrute Security
https://schrute-security.vercel.app/

Schrute Security is an Office-inspired cybersecurity learning and intelligence app. It brings public threat data and practical security training together, with an early dependency-scanning MVP for npm projects. Threat reports are identified as public claims, and classroom scenarios remain clearly labeled as fictional demo data.

## Screenshots

<table>
  <tr>
    <td align="center"><strong>Homepage</strong><br><img src="docs/screenshots/homepage.png" alt="Schrute Security homepage" width="100%"></td>
    <td align="center"><strong>Our mission</strong><br><img src="docs/screenshots/mission.png" alt="Our mission section" width="100%"></td>
  </tr>
  <tr>
    <td align="center"><strong>What we offer</strong><br><img src="docs/screenshots/features.png" alt="Four cybersecurity features" width="100%"></td>
    <td align="center"><strong>Scranton’s rules</strong><br><img src="docs/screenshots/scrantons-rules.png" alt="Scranton's cybersecurity rules" width="100%"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><strong>Global Threat Watch</strong><br><img src="docs/screenshots/global-threat-watch.png" alt="Global Threat Watch map and ransomware claim metrics" width="100%"></td>
  </tr>
</table>

## Run locally

1. Install Node.js 20 or later.
2. Run npm install.
3. Copy .env.example to .env.local. The app starts in demo mode without credentials.
4. Run npm run dev and open http://localhost:3000.
5. Use npm run build for a production build and npm test for unit tests.

## Supabase setup

Create a Supabase project, then configure NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and the server-only SUPABASE_SERVICE_ROLE_KEY. Apply supabase/migrations/202611100001_initial_schema.sql with the Supabase CLI (supabase db push) or a reviewed migration workflow. The migration enables RLS; public clients can read reference data, while there are no public write policies. Never expose the service role key in browser code.

The application currently uses a local demo data adapter. Supabase persistence and source ingestion require server credentials and are not active in demo mode.

## Threat data and source configuration

The Global Threat Watch reads Ransomwhere.org's cached ransomware victim feed and the CISA Known Exploited Vulnerabilities catalog through server-side endpoints. Ransomware claims are marked unverified; country markers show approximate reported victim-country centres, not precise incident or attacker locations. CISA vulnerability entries remain a separate stream.

Optional configuration placeholders are provided for OTX (OTX_API_KEY) and AbuseIPDB (ABUSEIPDB_API_KEY). They are deliberately not called from the browser. CISA publishes its KEV catalog as public data; before enabling ingestion, validate the current format, licensing, and update cadence against [CISA's KEV catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog). OTX offers API/TAXII access in its [official API documentation](https://otx.alienvault.com/api); AbuseIPDB documents API v2 at [docs.abuseipdb.com](https://docs.abuseipdb.com/). No provider is represented as synchronized until a source adapter persists a successful sync.

POST /api/ingestion/sync is protected by the server-only INGESTION_SECRET; it returns a clear not-configured response until a persistence adapter is installed. Do not expose this secret to client code. A scheduled GitHub Actions workflow should call a deployed protected endpoint only after provider adapters, Supabase persistence, and operational limits are configured.

## Features

- `/` — Office-themed homepage, product directory, and overview of the scanner MVP.
- `/threat-watch` — country-level map of reported ransomware victim claims, searchable claim feed, and a separate CISA KEV catalog. Ransomware entries are public claims, not independently confirmed breaches.
- `/threat-intelligence` — Office-themed security training archive with learning modules, quizzes, and security tips.
- `/defense-center` — practical security checklist and knowledge assessment. Progress is kept in the current page session.
- `/dependency-scanner` — early npm dependency scanner. Accepts `package.json`, an optional `package-lock.json`, or manually entered exact `name@version` entries. It queries OSV and checks matching CVEs against the CISA Known Exploited Vulnerabilities catalog.

### Dependency scanner: current scope

The scanner extracts direct manifest dependencies or resolved npm package versions from lockfiles, including nested packages. It sends package names, the npm ecosystem, and resolved versions (when available) to the server-side scan endpoint. Raw project files are not sent to OSV. OSV advisories are enriched with severity, CVE aliases, affected package summary, and fixed-version information when present in the advisory. The server correlates CVE aliases with CISA KEV and highlights known-exploited findings first. Results link to the OSV advisory, CVE record, and CISA remediation instructions where available.

This is a point-in-time lookup against public data, not a guarantee that software is secure, a software composition analysis certification, or a substitute for checking the project’s actual installed dependency tree. A `package-lock.json` improves accuracy by resolving exact and transitive versions. Manifest ranges such as `^4.17.0` cannot establish which version is installed, so matches are labeled for version verification. The first version caps input at 500 unique packages, JSON payloads at 5 MB, and displayed advisory details at 160 records. OSV or CISA outages are reported rather than treated as a clean scan.

Not implemented yet: project accounts, persisted scan history, continuous monitoring, dependency graph visualization, other package ecosystems, NVD enrichment, CI/CD integration, or team features. These are roadmap items rather than available functionality.

Map tiles use OpenFreeMap's Liberty style by default. Keep map attribution visible and review the provider's current [usage terms](https://openfreemap.org/).

## Testing and deployment

Run npm test for data tests; npm run build checks production compilation. Playwright is included for browser journeys, but a browser suite has not yet been authored. Deploy the Next.js app on Vercel, configure environment variables in project settings, and connect Supabase separately. Configure a scheduled workflow only after ingestion adapters are implemented and tested.

## Security notes

Passwords are scored only in local component state. File cryptography runs in the browser with Web Crypto AES-GCM, random 96-bit IVs, and authenticated decryption. Encryption keys are not persisted. Do not reuse production secrets in this learning application.
