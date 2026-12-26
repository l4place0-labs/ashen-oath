import fs from 'node:fs/promises';
import path from 'node:path';
import { AdversarialSuite } from '../src/analysis/AdversarialSuite.js';

async function main(): Promise<void> {
  const reportsDir = path.resolve(process.cwd(), 'reports');
  await fs.mkdir(reportsDir, { recursive: true });

  const report = AdversarialSuite.runAll();
  const outPath = path.join(reportsDir, 'adversarial-report.json');
  await fs.writeFile(outPath, JSON.stringify(report, null, 2), 'utf-8');

  console.log('=== Adversarial Testing Suite Report ===');
  console.log(
    `Total Probes: ${report.totalProbes} | Passed: ${report.passedProbes} | Failed: ${report.failedProbes} | Critical Failures: ${report.criticalFailures}`,
  );
  for (const r of report.results) {
    const status = r.passed ? 'PASS' : 'FAIL';
    console.log(`[${status}] (${r.severity}) ${r.probe} — ${r.details}`);
  }

  if (report.criticalFailures > 0 || !report.overallPassed) {
    console.error('Adversarial suite FAILED due to critical/unpassed probes.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
