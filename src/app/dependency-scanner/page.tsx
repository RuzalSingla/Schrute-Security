import { PageTitle } from '@/components/chrome';
import { DependencyScanner } from '@/components/dependency-scanner';

export const metadata = {
  title: 'Dependency Scanner — Schrute Security',
  description: 'Review npm dependencies against public vulnerability records.',
};

export default function DependencyScannerPage() {
  return <main className="scanner-page"><section className="section"><div className="wrap">
    <PageTitle kicker="File 03 · Software supply chain" title="Dependency Threat Scanner" description="A project-level security check from the Scranton cybersecurity desk. Start with your npm manifest; a lockfile gives the scan exact installed versions."/>
    <DependencyScanner/>
  </div></section></main>;
}
