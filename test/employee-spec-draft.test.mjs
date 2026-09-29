import assert from 'node:assert/strict';
import test from 'node:test';
import { compileFallback, provenanceForDraft } from '../build/employee-spec-draft.js';

const jobDescription = [
  'Customer Operations Specialist',
  'Own customer cases from intake through resolution.',
  '- Review customer requests within one business day.',
  '- Escalate refund requests over $500 for manager approval.',
  '- Create Jira issues to track unresolved vendor defects.',
].join('\n');

test('sample job description produces an ungranted fallback EmployeeSpec draft', () => {
  const draft = compileFallback(jobDescription, 'Customer Operations Specialist', 'Support');
  assert.equal(draft.mission, 'Deliver reliable customer operations specialist work for Support.');
  assert.deepEqual(draft.responsibilities, [
    'Own customer cases from intake through resolution.',
    'Review customer requests within one business day.',
    'Escalate refund requests over $500 for manager approval.',
    'Create Jira issues to track unresolved vendor defects.',
  ]);
  assert.deepEqual(draft.tools, []);
  assert.deepEqual(draft.policies, []);
});

test('draft provenance accepts exact source excerpts and labels unsupported fields as inference', () => {
  const draft = compileFallback(jobDescription, 'Customer Operations Specialist', 'Support');
  draft.successMetrics = [{ name: 'Resolution quality', target: 95 }];
  const provenance = provenanceForDraft(draft, [{ name: 'sample-job.md', text: jobDescription }], [
    { field: 'mission', source: 'sample-job.md', evidence: 'customer cases from intake through resolution' },
    { field: 'responsibilities', source: 'sample-job.md', evidence: 'A fabricated responsibility not in the job description.' },
  ]);

  assert.deepEqual(provenance.find((item) => item.field === 'mission'), {
    field: 'mission', source: 'sample-job.md', evidence: 'customer cases from intake through resolution', confidence: 0.85,
  });
  assert.equal(provenance.find((item) => item.field === 'responsibilities').confidence, 0.95);
  assert.deepEqual(provenance.find((item) => item.field === 'successMetrics'), {
    field: 'successMetrics', source: 'Unattributed draft inference', confidence: 0.25,
  });
});
