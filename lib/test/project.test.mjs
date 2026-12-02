import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBoard, findOption } from '../project.mjs';

const OPTIONS = ['New', 'Todo', 'In Progress', 'In Review', 'Blocked', 'Done'].map((name, i) => ({ id: 'opt' + i, name }));

/* A stand-in for GitHub's GraphQL endpoint: it answers the project lookup,
   the add and the status change, and records every call. */
function fakeGitHub({ project = { id: 'P1', title: 'feedback-tracker', field: { id: 'F1', options: OPTIONS } }, failOn = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const { query, variables } = JSON.parse(init.body);
    const kind = /repositoryOwner/.test(query) ? 'find' : /addProjectV2ItemById/.test(query) ? 'add' : 'set';
    calls.push({ kind, variables, auth: init.headers.Authorization });
    const answer = data => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
    if (failOn === kind) return answer({ errors: [{ message: 'Resource not accessible by integration' }] });
    if (kind === 'find') return answer({ data: { repositoryOwner: project ? { projectV2: project } : { projectV2: null } } });
    if (kind === 'add') return answer({ data: { addProjectV2ItemById: { item: { id: 'ITEM_' + variables.content } } } });
    return answer({ data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: variables.item } } } });
  };
  return { calls, fetchImpl };
}

test('an issue is added to the board and its Status set by the option name', async () => {
  const gh = fakeGitHub();
  const board = createBoard({ token: 't0ken', owner: 'brainbot-com', number: 1, fetchImpl: gh.fetchImpl });
  assert.equal(await board.setStatus('I_issue17', 'New'), 'ITEM_I_issue17');
  assert.deepEqual(gh.calls.map(c => c.kind), ['find', 'add', 'set']);
  assert.deepEqual(gh.calls[0].variables, { owner: 'brainbot-com', number: 1 });
  assert.deepEqual(gh.calls[2].variables, { project: 'P1', item: 'ITEM_I_issue17', field: 'F1', option: 'opt0' });
  assert.equal(gh.calls[0].auth, 'Bearer t0ken');
});

test('the project is looked up once per board, however many issues move', async () => {
  const gh = fakeGitHub();
  const board = createBoard({ token: 't', owner: 'brainbot-com', number: 1, fetchImpl: gh.fetchImpl });
  await board.setStatus('I_a', 'In Progress');
  await board.setStatus('I_a', 'In Review');
  assert.deepEqual(gh.calls.map(c => c.kind), ['find', 'add', 'set', 'add', 'set']);
  assert.equal(gh.calls[4].variables.option, 'opt3');
});

test('a Status name that is not on the board fails before anything changes, and names the options there are', async () => {
  const gh = fakeGitHub();
  const board = createBoard({ token: 't', owner: 'brainbot-com', number: 1, fetchImpl: gh.fetchImpl });
  await assert.rejects(board.setStatus('I_a', 'Agent blocked'), /no option "Agent blocked".*New, Todo, In Progress, In Review, Blocked, Done/);
  assert.deepEqual(gh.calls.map(c => c.kind), ['find'], 'no card was added');
  assert.throws(() => findOption(OPTIONS, 'in progress'), /no option/, 'names must match exactly, case included');
});

test('a missing project, a project without Status, and GitHub errors are reported as errors', async () => {
  const missing = createBoard({ token: 't', owner: 'brainbot-com', number: 9, fetchImpl: fakeGitHub({ project: null }).fetchImpl });
  await assert.rejects(missing.setStatus('I_a', 'New'), /no project number 9 owned by brainbot-com/);
  const noStatus = createBoard({ token: 't', owner: 'x', number: 1, fetchImpl: fakeGitHub({ project: { id: 'P', title: 'T', field: null } }).fetchImpl });
  await assert.rejects(noStatus.setStatus('I_a', 'New'), /no single-select field called Status/);
  const refused = createBoard({ token: 't', owner: 'x', number: 1, fetchImpl: fakeGitHub({ failOn: 'add' }).fetchImpl });
  await assert.rejects(refused.setStatus('I_a', 'New'), /Resource not accessible/);
});

test('a board needs a token, an owner name and a project number', () => {
  assert.throws(() => createBoard({ token: '', owner: 'a', number: 1 }), /no token/);
  assert.throws(() => createBoard({ token: 't', owner: 'a/b', number: 1 }), /owner/);
  assert.throws(() => createBoard({ token: 't', owner: 'a', number: 'x' }), /number/);
  assert.throws(() => createBoard({ token: 't', owner: 'a', number: 0 }), /number/);
});

test('a token function is asked before every call, so an expiring App token is renewed in between', async () => {
  const gh = fakeGitHub();
  let n = 0;
  const board = createBoard({ token: async () => 'ghs_' + (++n), owner: 'brainbot-com', number: 1, fetchImpl: gh.fetchImpl });
  await board.setStatus('I_a', 'New');
  assert.deepEqual(gh.calls.map(c => c.auth), ['Bearer ghs_1', 'Bearer ghs_2', 'Bearer ghs_3']);
});
