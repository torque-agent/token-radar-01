// Token Radar v2 entrypoint: reads sealed snapshot, builds validated board + offline dashboard data + dossier.
// Standard library only (Node 22 erasable TypeScript), deterministic across repeated runs.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSnapshot, buildRadar, boardIssue, dataScript } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

function cliOption(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  const inline = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1]!;
  if (inline) return inline.slice(name.length + 3);
  return fallback;
}

const inputArg = cliOption('input', '/input');
const outputDir = cliOption('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue) throw new Error(`Board gate check failed: ${issue}`);

mkdirSync(outputDir, { recursive: true });

const boardLines = board.map((row) => JSON.stringify(row)).join(',\n');
const boardPayload =
  `{\n"as_of":${JSON.stringify(snapshot.as_of)},\n` +
  `"source":${JSON.stringify(snapshot.source)},\n` +
  `"model_version":${JSON.stringify(radar.model_version)},\n` +
  `"reconciliation":${JSON.stringify(radar.reconciliation)},\n` +
  `"validation":${JSON.stringify(radar.validation)},\n` +
  `"integrity":${JSON.stringify(radar.integrity)},\n` +
  `"rows":[\n${boardLines}\n]}\n`;

writeFileSync(join(outputDir, 'board.json'), boardPayload);
writeFileSync(join(outputDir, 'data.js'), dataScript(radar));

for (const dirName of ['dashboard', 'screenshots'] as const) {
  const targetDir = join(outputDir, dirName);
  mkdirSync(targetDir, { recursive: true });
  const entries = readdirSync(join(repoRoot, dirName), { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    copyFileSync(join(repoRoot, dirName, entry.name), join(targetDir, entry.name));
  }
}

const dossier = buildDossier(outputDir, {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
});
writeFileSync(join(outputDir, 'dossier.json'), dossier);

const farmCount = board.filter((r) => r.verdict === 'FARM').length;
const margCount = board.filter((r) => r.verdict === 'MARGINAL').length;
const skipCount = board.filter((r) => r.verdict === 'SKIP').length;
console.log(
  `Signal Desk v2: ${board.length} rows (${radar.watchlist_size}/${radar.watchlist_size} watchlist, ` +
    `${radar.early_size} early), reconciled ${radar.reconciliation.reconciled_sum}/${radar.reconciliation.total_protocols}, ` +
    `verdicts FARM=${farmCount} MARGINAL=${margCount} SKIP=${skipCount}, hash=${radar.integrity.deterministic_board_sha256}`,
);
