import { context, jsonFile, options, summary } from './release-common.mjs';
const args = options(process.argv.slice(2));
const record = { schemaVersion: 1, kind: 'github-workflow-context', ...context(), phase: args.phase || 'ci', candidateSha: args.sha || process.env.GITHUB_SHA || null, note: 'Context only. Success requires the actual test, HTTP and deployment evidence.' };
await jsonFile(args.out || 'evidence/workflow-context.json', record);
await summary(`### ${record.phase}\n\nRun: ${record.runUrl || 'local preparation'}\n\nCandidate: \`${record.candidateSha || 'unset'}\`\n\nThis context record does not assert that tests or deployment passed.`);
