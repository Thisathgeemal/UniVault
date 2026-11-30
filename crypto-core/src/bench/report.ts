/** The shared text: Markdown tables and a JSON block. Figures, versions and fixed words only: nothing secret. */
import type { OperationResult, RunSettings } from './runner.js';
import { describeTarget, type TargetStatus } from './targets.js';

/** Also what the release-bundle check searches for. */
export const REPORT_FORMAT = 'univault-crypto-benchmark';

export interface CompatibilityResult {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

export interface BenchmarkReport {
  /** ISO 8601. */
  date: string;
  /** What the platform says about the device and the software, in order. */
  environment: Record<string, string>;
  settings: RunSettings;
  results: readonly OperationResult[];
  compatibility: readonly CompatibilityResult[];
}

export function formatMs(ms: number): string {
  if (ms >= 100) return ms.toFixed(0);
  if (ms >= 10) return ms.toFixed(1);
  return ms >= 0.1 ? ms.toFixed(2) : ms.toFixed(4);
}

export const STATUS_WORDS: Record<TargetStatus, string> = {
  within: 'within',
  over: 'OVER',
  under: 'UNDER (too fast)',
  none: '–',
};

/** One line, without the character that ends a table cell. */
const cell = (text: string): string => text.replace(/\s+/g, ' ').replaceAll('|', '/');
const row = (cells: readonly string[]): string => `| ${cells.map(cell).join(' | ')} |`;

export const markdownTable = (
  head: readonly string[],
  body: readonly (readonly string[])[],
): string => [row(head), row(head.map(() => '---')), ...body.map(row)].join('\n');

export function resultsTable(results: readonly OperationResult[]): string {
  return markdownTable(
    ['Operation', 'Runs', 'Min', 'Median', 'p95', 'Max', 'Target (median)', 'Status'],
    results.map((result) =>
      result.state === 'measured'
        ? [
            result.label,
            String(result.stats.runs),
            formatMs(result.stats.min),
            formatMs(result.stats.median),
            formatMs(result.stats.p95),
            formatMs(result.stats.max),
            describeTarget(result.target),
            STATUS_WORDS[result.status],
          ]
        : [result.label, '–', '–', '–', '–', '–', '–', `${result.state}: ${result.reason}`],
    ),
  );
}

export function formatReport(report: BenchmarkReport): string {
  const { date, environment, results, compatibility } = report;
  const sections = [
    '# UniVault crypto benchmark',
    markdownTable(['Environment', 'Value'], [['Date', date], ...Object.entries(environment)]),
    '## Results (ms)',
    resultsTable(results),
  ];
  if (compatibility.length > 0) {
    sections.push(
      '## Compatibility',
      markdownTable(
        ['Check', 'Result', 'Details'],
        compatibility.map(({ label, pass, detail }) => [label, pass ? 'pass' : 'FAIL', detail]),
      ),
    );
  }
  const data = JSON.stringify({ format: REPORT_FORMAT, version: 1, ...report });
  sections.push(`## Data\n\n\`\`\`json\n${data}\n\`\`\``);
  return `${sections.join('\n\n')}\n`;
}
