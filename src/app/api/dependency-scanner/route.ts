import { collectDependencies, ScannerInputError, type Dependency } from '@/lib/dependency-scanner';

export const runtime = 'nodejs';
export const maxDuration = 60;

const OSV_BATCH_URL = 'https://api.osv.dev/v1/querybatch';
const OSV_VULNERABILITY_URL = 'https://api.osv.dev/v1/vulns/';
const CISA_KEV_URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_ADVISORIES = 160;

type OsvVulnerability = {
  id: string;
  aliases?: string[];
  summary?: string;
  details?: string;
  severity?: Array<{ type?: string; score?: string }>;
  database_specific?: { severity?: string; [key: string]: unknown };
  affected?: Array<{
    package?: { name?: string; ecosystem?: string };
    ranges?: Array<{ events?: Array<Record<string, string>> }>;
  }>;
};

type KevEntry = { cveID: string; dateAdded: string; requiredAction: string; knownRansomwareCampaignUse?: string };

let kevCache: { expiresAt: number; byCve: Map<string, KevEntry>; catalogVersion?: string } | undefined;

function responseError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

function cvss3Score(vector: string) {
  const parts = Object.fromEntries(vector.split('/').slice(1).map(part => part.split(':', 2))) as Record<string, string>;
  const av = ({ N: 0.85, A: 0.62, L: 0.55, P: 0.2 } as Record<string, number>)[parts.AV];
  const ac = ({ L: 0.77, H: 0.44 } as Record<string, number>)[parts.AC];
  const ui = ({ N: 0.85, R: 0.62 } as Record<string, number>)[parts.UI];
  const scopeChanged = parts.S === 'C';
  const pr = (scopeChanged ? { N: 0.85, L: 0.68, H: 0.5 } : { N: 0.85, L: 0.62, H: 0.27 } as Record<string, number>)[parts.PR];
  const impactValue = (value?: string) => ({ H: 0.56, L: 0.22, N: 0 } as Record<string, number>)[value ?? ''];
  const confidentiality = impactValue(parts.C);
  const integrity = impactValue(parts.I);
  const availability = impactValue(parts.A);
  if ([av, ac, pr, ui, confidentiality, integrity, availability].some(value => value === undefined)) return undefined;
  const impactSubScore = 1 - (1 - confidentiality!) * (1 - integrity!) * (1 - availability!);
  const impact = scopeChanged
    ? 7.52 * (impactSubScore - 0.029) - 3.25 * (impactSubScore - 0.02) ** 15
    : 6.42 * impactSubScore;
  if (impact <= 0) return 0;
  const exploitability = 8.22 * av! * ac! * pr! * ui!;
  const score = scopeChanged ? Math.min(1.08 * (impact + exploitability), 10) : Math.min(impact + exploitability, 10);
  return Math.ceil(score * 10) / 10;
}

function severityFor(vulnerability: OsvVulnerability) {
  const rawDeclared = vulnerability.database_specific?.severity;
  const declared = typeof rawDeclared === 'string' ? rawDeclared.toUpperCase() : undefined;
  if (declared && ['CRITICAL', 'HIGH', 'MEDIUM', 'MODERATE', 'LOW'].includes(declared)) {
    return declared === 'MODERATE' ? 'MEDIUM' : declared;
  }
  const scoreEntry = vulnerability.severity?.find(item => item.type?.toUpperCase().includes('CVSS'));
  if (!scoreEntry?.score) return 'Unknown';
  const numeric = Number(scoreEntry.score);
  const score = Number.isFinite(numeric) ? numeric : cvss3Score(scoreEntry.score);
  if (score === undefined) return 'Unknown';
  if (score >= 9) return 'Critical';
  if (score >= 7) return 'High';
  if (score >= 4) return 'Medium';
  return 'Low';
}

function fixedVersionFor(vulnerability: OsvVulnerability, name: string) {
  for (const affected of vulnerability.affected ?? []) {
    if (affected.package?.name?.toLowerCase() !== name.toLowerCase()) continue;
    for (const range of affected.ranges ?? []) {
      for (const event of range.events ?? []) {
        if (event.fixed) return event.fixed;
      }
    }
  }
  return undefined;
}

async function getKevCatalog() {
  if (kevCache && kevCache.expiresAt > Date.now()) return kevCache;
  const response = await fetch(CISA_KEV_URL, { cache: 'no-store', signal: AbortSignal.timeout(9000) });
  if (!response.ok) throw new Error('CISA catalog is unavailable');
  const data = await response.json() as { catalogVersion?: string; vulnerabilities?: KevEntry[] };
  if (!Array.isArray(data.vulnerabilities)) throw new Error('CISA catalog response was invalid');
  kevCache = {
    expiresAt: Date.now() + 6 * 60 * 60 * 1000,
    byCve: new Map(data.vulnerabilities.filter(entry => entry?.cveID).map(entry => [entry.cveID.toUpperCase(), entry])),
    catalogVersion: data.catalogVersion,
  };
  return kevCache;
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, task: (item: T) => Promise<R>) {
  const output = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      output[index] = await task(items[index]);
    }
  }));
  return output;
}

export async function POST(request: Request) {
  try {
    const contentLength = Number(request.headers.get('content-length') ?? 0);
    if (contentLength > MAX_BODY_BYTES) return responseError('The upload is larger than the 5 MB scan limit.', 413);
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return responseError('The upload is larger than the 5 MB scan limit.', 413);

    let input: { manifest?: unknown; lockfile?: unknown; manual?: unknown };
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return responseError('The scan request must be a JSON object.', 400);
      input = parsed as { manifest?: unknown; lockfile?: unknown; manual?: unknown };
    } catch {
      return responseError('The scan request must be valid JSON.', 400);
    }

    const dependencies = collectDependencies(input);
    const packageQueries = dependencies.map(dependency => ({
      package: { name: dependency.name, ecosystem: 'npm' },
      ...(dependency.versionResolved ? { version: dependency.version } : {}),
    }));
    const [queryResponses, kevResult] = await Promise.all([
      mapWithConcurrency(Array.from({ length: Math.ceil(packageQueries.length / 100) }, (_, index) => packageQueries.slice(index * 100, (index + 1) * 100)), 3, async queries => {
        const response = await fetch(OSV_BATCH_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ queries }),
          cache: 'no-store',
          signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) throw new Error('OSV query failed');
        const data = await response.json() as { results?: Array<{ vulns?: Array<{ id?: string }>; next_page_token?: string }> };
        if (!Array.isArray(data.results) || data.results.length !== queries.length) throw new Error('OSV returned an incomplete batch');
        return data;
      }),
      getKevCatalog().then(value => ({ ok: true as const, value })).catch(() => ({ ok: false as const })),
    ]);

    const advisoryByDependency = new Map<string, Set<string>>();
    const advisoryIds = new Set<string>();
    queryResponses.forEach((result, batchIndex) => {
      const entries = result.results ?? [];
      entries.forEach((entry, itemIndex) => {
        const dependency = dependencies[batchIndex * 100 + itemIndex];
        if (!dependency) return;
        const key = `${dependency.name}\0${dependency.version}`;
        const ids = advisoryByDependency.get(key) ?? new Set<string>();
        for (const vulnerability of entry.vulns ?? []) {
          if (!vulnerability.id) continue;
          ids.add(vulnerability.id);
          advisoryIds.add(vulnerability.id);
        }
        advisoryByDependency.set(key, ids);
      });
    });

    const idsToFetch = [...advisoryIds].slice(0, MAX_ADVISORIES);
    const details = await mapWithConcurrency(idsToFetch, 12, async id => {
      const response = await fetch(`${OSV_VULNERABILITY_URL}${encodeURIComponent(id)}`, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      return response.ok ? await response.json() as OsvVulnerability : undefined;
    });
    const advisoryDetailsUnavailable = details.some(detail => !detail?.id);
    const detailsById = new Map(details.filter((item): item is OsvVulnerability => Boolean(item?.id)).map(item => [item.id, item]));
    const kev = kevResult.ok ? kevResult.value : undefined;

    const findings = dependencies.flatMap(dependency => {
      const ids = advisoryByDependency.get(`${dependency.name}\0${dependency.version}`) ?? new Set<string>();
      return [...ids].flatMap(id => {
        const vulnerability = detailsById.get(id);
        if (!vulnerability) return [];
        const aliases = [...new Set([...(id.startsWith('CVE-') ? [id] : []), ...(vulnerability.aliases ?? [])])];
        const kevEntry = kev && aliases.map(alias => kev.byCve.get(alias.toUpperCase())).find(Boolean);
        const severity = severityFor(vulnerability);
        const description = (vulnerability.summary || vulnerability.details || 'No summary was provided by the advisory source.').replace(/\s+/g, ' ').slice(0, 420);
        return [{
          id,
          aliases,
          packageName: dependency.name,
          installedVersion: dependency.version,
          versionResolved: dependency.versionResolved,
          severity,
          priority: kevEntry ? 'Actively exploited' : !dependency.versionResolved ? 'Verify version' : severity,
          summary: description,
          fixedVersion: fixedVersionFor(vulnerability, dependency.name),
          osvUrl: `https://osv.dev/vulnerability/${encodeURIComponent(id)}`,
          kev: kevEntry ? { dateAdded: kevEntry.dateAdded, requiredAction: kevEntry.requiredAction, knownRansomwareCampaignUse: kevEntry.knownRansomwareCampaignUse } : undefined,
        }];
      });
    });

    const rank = (finding: typeof findings[number]) => finding.kev ? 0 : finding.priority === 'Critical' ? 1 : finding.priority === 'High' ? 2 : finding.priority === 'Verify version' ? 3 : 4;
    findings.sort((a, b) => rank(a) - rank(b) || a.packageName.localeCompare(b.packageName));
    const lockfileProvided = Boolean(input.lockfile);
    const osvHasMorePages = queryResponses.some(result => result.results?.some(entry => Boolean(entry.next_page_token)));
    return Response.json({
      source: { name: 'Open Source Vulnerabilities (OSV)', url: 'https://osv.dev', kevCatalogUrl: CISA_KEV_URL, kevCatalogVersion: kev?.catalogVersion },
      scannedAt: new Date().toISOString(),
      dependencyCount: dependencies.length,
      vulnerableDependencyCount: new Set(findings.map(finding => `${finding.packageName}\0${finding.installedVersion}`)).size,
      kevFindingCount: findings.filter(finding => finding.kev).length,
      kevStatus: kev ? 'available' : 'unavailable',
      lockfileProvided,
      findings,
      findingsTruncated: advisoryIds.size > MAX_ADVISORIES || osvHasMorePages,
      advisoryDetailsUnavailable,
      unresolvedVersions: dependencies.filter(dependency => !dependency.versionResolved).length,
    });
  } catch (error) {
    if (error instanceof ScannerInputError) return responseError(error.message, error.status);
    console.error('Dependency scanner failed:', error);
    return responseError('The vulnerability sources could not be reached. Please retry the scan in a moment.', 502);
  }
}
