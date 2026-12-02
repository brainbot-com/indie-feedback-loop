/* The tracking board: a GitHub Project (v2) owned by a user or an
   organisation. The judge adds every issue it files with Status "New"; the
   implementation agent moves its issue to "In Progress", then "In Review" or
   "Blocked". Both use this module.

   The token must be able to change projects: a classic token with the
   `project` scope, or a GitHub App token with Projects read and write. The
   Actions GITHUB_TOKEN cannot ("scoped to the repository level and cannot
   access projects"). Status options are looked up by their exact names. */

const API = 'https://api.github.com/graphql';

/* The project, its Status field and that field's options, by owner and
   number. repositoryOwner covers users and organisations in one query. */
const FIND_PROJECT = `query($owner: String!, $number: Int!) {
  repositoryOwner(login: $owner) {
    ... on ProjectV2Owner {
      projectV2(number: $number) {
        id
        title
        field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } }
      }
    }
  }
}`;
const ADD_ITEM = `mutation($project: ID!, $content: ID!) {
  addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } }
}`;
const SET_STATUS = `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
  updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) {
    projectV2Item { id }
  }
}`;

/* The option with exactly this name, or an error that lists the ones there
   are (a renamed option is the likeliest mistake). */
export function findOption(options, name) {
  const option = (options || []).find(o => o.name === name);
  if (!option) throw new Error(`the board's Status field has no option "${name}" (it has: ${(options || []).map(o => o.name).join(', ') || 'none'})`);
  return option;
}

/* createBoard({ token, owner, number }) -> { setStatus(contentId, status) }.
   token is the token itself, or a function that returns it (or a promise of
   it), asked before every call: a GitHub App's token expires after an hour.
   contentId is the issue's node ID (the `node_id` of the REST API).
   setStatus adds the issue to the project when it is not there yet (adding
   an issue that is already there returns its existing card) and sets the
   Status. It returns the card's ID and throws on any failure: callers decide
   that a board failure never stops their real work. fetchImpl is for tests. */
export function createBoard({ token, owner, number, fetchImpl = fetch }) {
  if (!token) throw new Error('no token for the board');
  if (!/^[\w.-]+$/.test(String(owner || ''))) throw new Error('the board owner must be a GitHub account or organisation name');
  if (!(Number.isInteger(Number(number)) && Number(number) > 0)) throw new Error('the board number must be a positive whole number');

  async function graphql(query, variables) {
    const current = typeof token === 'function' ? await token() : token;
    const res = await fetchImpl(API, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + current, 'Content-Type': 'application/json', 'User-Agent': 'indie-feedback-loop' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = null; }
    if (!res.ok) throw new Error(`GitHub GraphQL: ${res.status} ${text.slice(0, 300)}`);
    if (data && data.errors && data.errors.length) throw new Error('GitHub GraphQL: ' + data.errors.map(e => e.message).join('; ').slice(0, 500));
    if (!data || !data.data) throw new Error('GitHub GraphQL: no data in the answer');
    return data.data;
  }

  /* looked up once per board object, then reused */
  let project = null;
  async function findProject() {
    if (project) return project;
    const data = await graphql(FIND_PROJECT, { owner, number: Number(number) });
    const p = data.repositoryOwner && data.repositoryOwner.projectV2;
    if (!p) throw new Error(`no project number ${number} owned by ${owner}, or the token cannot see it`);
    if (!p.field || !p.field.id) throw new Error(`the project "${p.title}" has no single-select field called Status`);
    project = { id: p.id, title: p.title, fieldId: p.field.id, options: p.field.options || [] };
    return project;
  }

  async function setStatus(contentId, status) {
    if (!contentId) throw new Error('no issue node ID');
    const p = await findProject();
    const option = findOption(p.options, status);
    const added = await graphql(ADD_ITEM, { project: p.id, content: contentId });
    const itemId = added.addProjectV2ItemById && added.addProjectV2ItemById.item && added.addProjectV2ItemById.item.id;
    if (!itemId) throw new Error('GitHub did not return the card for the issue');
    await graphql(SET_STATUS, { project: p.id, item: itemId, field: p.fieldId, option: option.id });
    return itemId;
  }

  return { setStatus };
}
