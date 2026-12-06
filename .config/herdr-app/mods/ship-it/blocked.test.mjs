import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeBlock } from './blocked.js';

const pr = (over) => ({ baseRefName: 'master', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', ...over });
const checks = (...buckets) => buckets.map((bucket) => ({ bucket }));

test('a PR GitHub would merge is not blocked', () => {
  assert.equal(mergeBlock(pr(), checks('pass')), null);
  assert.equal(mergeBlock(pr({ mergeStateStatus: 'HAS_HOOKS' }), null), null);
});

test('failing optional checks do not block: GitHub still merges', () => {
  assert.equal(mergeBlock(pr({ mergeStateStatus: 'UNSTABLE' }), checks('fail')), null);
});

test('a merge state GitHub is still computing does not block', () => {
  assert.equal(mergeBlock(pr({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }), null), null);
});

test('conflicts block', () => {
  assert.equal(mergeBlock(pr({ mergeable: 'CONFLICTING' }), null), 'Conflicts with master');
  assert.equal(mergeBlock(pr({ mergeStateStatus: 'DIRTY' }), null), 'Conflicts with master');
});

test('a branch that must be updated first blocks', () => {
  assert.match(mergeBlock(pr({ mergeStateStatus: 'BEHIND' }), null), /^Behind master/);
});

test('blocked by required checks names the running and failing ones', () => {
  const why = mergeBlock(pr({ mergeStateStatus: 'BLOCKED' }), checks('pass', 'pass', 'pending', 'fail', 'cancel'));
  assert.equal(why, 'Merge blocked: 2 checks failing, 1 check still running');
});

test('blocked by a required review says so', () => {
  assert.equal(mergeBlock(pr({ mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }), checks('pass')), 'Merge blocked: not approved yet');
  assert.equal(mergeBlock(pr({ mergeStateStatus: 'BLOCKED', reviewDecision: 'CHANGES_REQUESTED' }), null), 'Merge blocked: changes requested');
});

test('blocked with no visible cause still blocks', () => {
  assert.equal(mergeBlock(pr({ mergeStateStatus: 'BLOCKED' }), checks('pass')), 'Merge blocked by branch rules');
});
