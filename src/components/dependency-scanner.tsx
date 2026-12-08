'use client';

import { useState, type FormEvent, type ChangeEvent } from 'react';
import { AlertTriangle, ArrowDownToLine, ArrowRight, CheckCircle2, FileJson2, LoaderCircle, Search, ShieldAlert, ShieldCheck } from 'lucide-react';

type Finding = {
  id: string;
  aliases: string[];
  packageName: string;
  installedVersion: string;
  versionResolved: boolean;
  severity: string;
  priority: string;
  summary: string;
  fixedVersion?: string;
  osvUrl: string;
  kev?: { dateAdded: string; requiredAction: string; knownRansomwareCampaignUse?: string };
};

type ScanResult = {
  scannedAt: string;
  dependencyCount: number;
  vulnerableDependencyCount: number;
  kevFindingCount: number;
  kevStatus: 'available' | 'unavailable';
  lockfileProvided: boolean;
  findings: Finding[];
  findingsTruncated: boolean;
  advisoryDetailsUnavailable: boolean;
  unresolvedVersions: number;
};

type SelectedFile = { file: File; value: Record<string, unknown> };

async function readJsonFile(file: File, expectedName: string) {
  if (file.size > 5 * 1024 * 1024) throw new Error(`${expectedName} must be smaller than 5 MB.`);
  let value: unknown;
  try {
    value = JSON.parse(await file.text());
  } catch {
    throw new Error(`${file.name} is not valid JSON.`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${file.name} must contain a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function UploadCard({ label, description, expectedName, selected, onChange }: {
  label: string;
  description: string;
  expectedName: string;
  selected?: SelectedFile;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return <label className="scanner-upload-card">
    <span className="scanner-upload-icon"><FileJson2 size={22}/></span>
    <span className="scanner-upload-copy"><strong>{label}</strong><span>{selected?.file.name ?? description}</span></span>
    <span className="scanner-upload-action">{selected ? 'Replace file' : 'Choose file'}</span>
    <input type="file" accept=".json,application/json" onChange={onChange} aria-label={label}/>
    <span className="scanner-visually-hidden">Select a {expectedName} JSON file</span>
  </label>;
}

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Just now' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function DependencyScanner() {
  const [manifest, setManifest] = useState<SelectedFile>();
  const [lockfile, setLockfile] = useState<SelectedFile>();
  const [manual, setManual] = useState('');
  const [result, setResult] = useState<ScanResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function fileChanged(event: ChangeEvent<HTMLInputElement>, expectedName: string, setter: (file: SelectedFile | undefined) => void) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json')) {
      setter(undefined);
      setError('Choose a .json file for this scan.');
      return;
    }
    try {
      setter({ file, value: await readJsonFile(file, expectedName) });
      setError('');
      setResult(undefined);
    } catch (caught) {
      setter(undefined);
      setError(caught instanceof Error ? caught.message : 'Could not read that file.');
    }
    event.target.value = '';
  }

  async function runScan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setResult(undefined);
    if (!manifest && !lockfile && !manual.trim()) {
      setError('Add a package.json, a package-lock.json, or enter dependencies below.');
      return;
    }

    setBusy(true);
    try {
      const response = await fetch('/api/dependency-scanner', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ manifest: manifest?.value, lockfile: lockfile?.value, manual }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'The scan could not be completed.');
      setResult(data as ScanResult);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The scan could not be completed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const packageFile = manifest?.file.name ?? lockfile?.file.name ?? 'No project files selected';
  const riskWord = result?.kevFindingCount ? 'Immediate attention' : result?.vulnerableDependencyCount ? 'Review findings' : 'No known matches';

  return <div className="scanner-tool">
    <div className="scanner-tool-heading">
      <div>
        <div className="eyebrow">Dunder Mifflin · Software supply chain desk</div>
        <h2>Check the packages in your project.</h2>
        <p>Scan npm dependencies against public vulnerability records, then review the versions that need attention.</p>
      </div>
      <div className="scanner-file-stamp"><span>PROJECT FILE</span><strong>{packageFile}</strong></div>
    </div>

    <form className="scanner-workbench paper-card" onSubmit={runScan}>
      <div className="scanner-section-title"><span className="scanner-step">01</span><div><h3>Bring the project file</h3><p>Use package.json to begin. Add the lockfile for exact versions and transitive packages.</p></div></div>
      <div className="scanner-upload-grid">
        <UploadCard label="package.json" expectedName="package.json" description="Required for a manifest scan" selected={manifest} onChange={event => void fileChanged(event, 'package.json', setManifest)}/>
        <UploadCard label="package-lock.json" expectedName="package-lock.json" description="Recommended · resolves installed versions" selected={lockfile} onChange={event => void fileChanged(event, 'package-lock.json', setLockfile)}/>
      </div>
      <div className="scanner-or"><span>or enter exact versions</span></div>
      <label className="scanner-manual-label" htmlFor="scanner-manual">Dependencies</label>
      <textarea id="scanner-manual" value={manual} onChange={event => { setManual(event.target.value); setResult(undefined); }} placeholder={'lodash@4.17.20\n@scope/package@1.2.3'} rows={3}/>
      <p className="scanner-field-note">One npm package per line. Use the exact installed version.</p>
      <div className="scanner-form-footer"><p><ShieldCheck size={16}/> Files stay in this request; only package names and versions are sent to OSV.</p><button className="btn" type="submit" disabled={busy}>{busy ? <><LoaderCircle size={17} className="scanner-spin"/> Checking packages…</> : <><Search size={17}/> Scan dependencies</>}</button></div>
      {error && <div className="scanner-error" role="alert"><AlertTriangle size={18}/><span>{error}</span></div>}
    </form>

    {result && <section className="scanner-results" aria-live="polite" aria-labelledby="scanner-results-title">
      <div className="scanner-results-heading"><div><div className="eyebrow">Security review · {displayDate(result.scannedAt)}</div><h2 id="scanner-results-title">{riskWord}</h2><p>Reviewed {result.dependencyCount} dependencies from {result.lockfileProvided ? 'your npm lockfile' : 'the files and entries provided'}.</p></div><span className={`scanner-assessment ${result.kevFindingCount ? 'is-urgent' : result.vulnerableDependencyCount ? 'has-findings' : 'is-clear'}`}>{result.kevFindingCount ? <ShieldAlert size={18}/> : result.vulnerableDependencyCount ? <AlertTriangle size={18}/> : <CheckCircle2 size={18}/>} {result.kevFindingCount ? `${result.kevFindingCount} CISA KEV match${result.kevFindingCount === 1 ? '' : 'es'}` : result.vulnerableDependencyCount ? `${result.vulnerableDependencyCount} package${result.vulnerableDependencyCount === 1 ? '' : 's'} with advisories` : 'No OSV matches found'}</span></div>
      <div className="scanner-metrics"><article className="paper-card"><span>Dependencies checked</span><strong>{result.dependencyCount}</strong></article><article className="paper-card"><span>Packages with matches</span><strong>{result.vulnerableDependencyCount}</strong></article><article className="paper-card"><span>Known exploited (KEV)</span><strong>{result.kevStatus === 'available' ? result.kevFindingCount : '—'}</strong></article></div>
      {result.unresolvedVersions > 0 && <div className="scanner-caveat"><AlertTriangle size={18}/><p><strong>{result.unresolvedVersions} version{result.unresolvedVersions === 1 ? '' : 's'} could not be resolved.</strong> Without a lockfile, package.json ranges can produce possible matches that need confirmation against the installed version.</p></div>}
      {result.kevStatus === 'unavailable' && <p className="scanner-source-note">OSV results loaded, but CISA’s KEV catalog could not be reached. Exploitation status is not confirmed for this scan.</p>}
      {result.findingsTruncated && <p className="scanner-caveat"><AlertTriangle size={18}/> The display is capped at the first 160 matched advisories. Run a smaller project scan to see the rest.</p>}
      {result.advisoryDetailsUnavailable && <p className="scanner-source-note">Some advisory details could not be loaded from OSV. Results may be incomplete; retry the scan to refresh them.</p>}
      {result.findings.length ? <div className="scanner-finding-list">{result.findings.map((finding, index) => <article className={`scanner-finding paper-card ${finding.kev ? 'scanner-finding-kev' : ''}`} key={`${finding.packageName}-${finding.installedVersion}-${finding.id}-${index}`}>
        <div className="scanner-finding-top"><div><span className={`scanner-severity severity-${finding.severity.toLowerCase()}`}>{finding.severity}</span>{finding.kev && <span className="scanner-kev-label">CISA KEV · Active exploitation</span>}{!finding.versionResolved && <span className="scanner-version-label">Version to verify</span>}</div><a href={finding.osvUrl} target="_blank" rel="noreferrer">{finding.id} <ArrowRight size={14}/></a></div>
        <h3>{finding.packageName} <span>@ {finding.installedVersion}</span></h3>
        <p>{finding.summary}</p>
        <div className="scanner-advisory-meta">{finding.aliases.filter(alias => alias.startsWith('CVE-')).slice(0, 3).map(alias => <a key={alias} href={`https://www.cve.org/CVERecord?id=${encodeURIComponent(alias)}`} target="_blank" rel="noreferrer">{alias}</a>)}{finding.fixedVersion && <span>OSV lists {finding.fixedVersion} as a fixed version.</span>}</div>
        {finding.kev && <div className="scanner-kev-action"><strong>CISA required action</strong><span>{finding.kev.requiredAction}</span></div>}
      </article>)}</div> : result.advisoryDetailsUnavailable ? <div className="scanner-no-findings paper-card"><AlertTriangle size={28}/><div><h3>Advisory details are incomplete.</h3><p>OSV identified records, but some could not be retrieved. Retry this scan before drawing conclusions.</p></div></div> : <div className="scanner-no-findings paper-card"><CheckCircle2 size={28}/><div><h3>No known advisories matched these versions.</h3><p>This is a point-in-time check of OSV records and the available CISA KEV catalog, not a guarantee that a package is secure.</p></div></div>}
      <div className="scanner-sources"><ArrowDownToLine size={16}/><span>Sources:</span><a href="https://osv.dev" target="_blank" rel="noreferrer">OSV vulnerability database</a><span>·</span><a href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog" target="_blank" rel="noreferrer">CISA KEV catalog</a></div>
    </section>}
  </div>;
}
