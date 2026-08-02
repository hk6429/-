import { readFile } from 'node:fs/promises';

const allowedStatuses = new Set(['pending', 'fixed']);
const expectedStatus = process.argv[2] ?? 'pending';

if (!allowedStatuses.has(expectedStatus)) {
  throw new Error('Status argument must be pending or fixed');
}

const source = await readFile(
  new URL('../docs/reviews/30-item-improvement-matrix.md', import.meta.url),
  'utf8',
);
const rows = source
  .split('\n')
  .filter((line) => /^\|\s*T\d{2}\s*\|/.test(line))
  .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));

if (rows.length !== 30) {
  throw new Error(`Expected 30 rows, received ${rows.length}`);
}
if (rows.some((row) => row.length !== 7 || row.some((cell) => cell.length === 0))) {
  throw new Error('Every matrix row must contain seven non-empty cells');
}

const ids = rows.map((row) => row[0]);
const expectedIds = Array.from({ length: 30 }, (_, index) =>
  `T${String(index + 1).padStart(2, '0')}`,
);
if (ids.some((id, index) => id !== expectedIds[index])) {
  throw new Error('Review IDs must be sequential from T01 through T30');
}

const reviewers = rows.map((row) => row[1]);
const counts = Object.fromEntries(
  ['Veteran', 'NewTeacher', 'Counseling', 'Privacy'].map((reviewer) => [
    reviewer,
    reviewers.filter((value) => value === reviewer).length,
  ]),
);
const expectedCounts = {
  Veteran: 8,
  NewTeacher: 8,
  Counseling: 7,
  Privacy: 7,
};
if (JSON.stringify(counts) !== JSON.stringify(expectedCounts)) {
  throw new Error(`Reviewer counts are invalid: ${JSON.stringify(counts)}`);
}
if (reviewers.some((reviewer) => !(reviewer in expectedCounts))) {
  throw new Error('Matrix contains an unknown reviewer');
}

const normalize = (value) =>
  value
    .normalize('NFKC')
    .toLocaleLowerCase('zh-Hant-TW')
    .replace(/[\p{P}\p{S}\s]/gu, '');
const assertUnique = (columnIndex, label) => {
  const values = rows.map((row) => normalize(row[columnIndex]));
  if (new Set(values).size !== values.length) {
    throw new Error(`${label} values must be unique after normalization`);
  }
};
assertUnique(2, 'Problem');
assertUnique(4, 'Acceptance test');

const statuses = rows.map((row) => row[5]);
if (statuses.some((status) => status !== expectedStatus)) {
  throw new Error(`Every row must have status ${expectedStatus}`);
}

if (expectedStatus === 'fixed') {
  const testPathPattern =
    /(?:^|[\s`(])(?:src|tests?|e2e|scripts)\/[^\s`|)]+(?:\.(?:test|spec))?\.[cm]?[jt]sx?/i;
  const commitPattern = /\b[0-9a-f]{7,40}\b/i;
  for (const [index, row] of rows.entries()) {
    const evidence = row[6];
    if (!testPathPattern.test(evidence) || !commitPattern.test(evidence)) {
      throw new Error(
        `${row[0] || expectedIds[index]} fixed evidence requires a test path and commit SHA`,
      );
    }
  }
}

console.log(`Review matrix verified: 30 rows, status=${expectedStatus}`);
