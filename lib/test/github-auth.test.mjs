import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createGitHubAuth, appJwt } from '../github-auth.mjs';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' });
const T0 = Date.parse('2026-12-02T10:00:00Z');

/* A stand-in for GitHub's App endpoints: it lists the installations, hands
   out numbered installation tokens valid for one hour from the clock, and
   records every call with the JSON Web Token it was sent. */
function fakeGitHub({ installations = [{ id: 77, account: { login: 'brainbot-com' } }], clock, status = 200 } = {}) {
  const calls = [];
  let issued = 0;
  const fetchImpl = async (url, init) => {
    const path = url.replace('https://api.github.com', '');
    calls.push({ method: init.method, path, jwt: init.headers.Authorization.replace('Bearer ', '') });
    const answer = (code, data) => ({ ok: code < 300, status: code, text: async () => JSON.stringify(data) });
    if (status !== 200) return answer(status, { message: 'A JSON web token could not be decoded' });
    if (path.startsWith('/app/installations?')) return answer(200, installations);
    const m = path.match(/^\/app\/installations\/(\d+)\/access_tokens$/);
    if (m) { issued++; return answer(201, { token: `ghs_${m[1]}_${issued}`, expires_at: new Date(clock() + 3600e3).toISOString() }); }
    return answer(404, { message: 'Not Found' });
  };
  return { calls, fetchImpl };
}

test('the App signs a short RS256 token with its ID, issued in the past for clock drift and valid under ten minutes', () => {
  const jwt = appJwt({ appId: '123456', privateKey: crypto.createPrivateKey(PEM), nowMs: T0 });
  const [head, body, sig] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { alg: 'RS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(body, 'base64url'));
  assert.equal(claims.iss, '123456');
  assert.equal(claims.iat, T0 / 1000 - 60);
  assert.ok(claims.exp - T0 / 1000 <= 600 && claims.exp > T0 / 1000);
  assert.ok(crypto.verify('RSA-SHA256', Buffer.from(head + '.' + body), publicKey, Buffer.from(sig, 'base64url')), 'signed with the App key');
});

test('with an App, the only installation is found by itself and its token reused until five minutes before it expires', async () => {
  let now = T0;
  const gh = fakeGitHub({ clock: () => now });
  const auth = createGitHubAuth({ appId: '123456', privateKey: PEM, fetchImpl: gh.fetchImpl, now: () => now });
  assert.equal(auth.mode, 'app');
  assert.equal(await auth.token(), 'ghs_77_1');
  assert.deepEqual(gh.calls.map(c => c.method + ' ' + c.path), ['GET /app/installations?per_page=100', 'POST /app/installations/77/access_tokens']);
  assert.equal(auth.describe(), 'GitHub App 123456, installation 77');

  now = T0 + 54 * 60e3;   /* six minutes left: still good */
  assert.equal(await auth.token(), 'ghs_77_1');
  now = T0 + 56 * 60e3;   /* four minutes left: renewed, the installation not looked up again */
  assert.equal(await auth.token(), 'ghs_77_2');
  assert.deepEqual(gh.calls.map(c => c.method + ' ' + c.path).slice(2), ['POST /app/installations/77/access_tokens']);
  assert.equal(gh.calls.length, 3);
});

test('callers asking at the same moment share one token request', async () => {
  const gh = fakeGitHub({ clock: () => T0 });
  const auth = createGitHubAuth({ appId: '1', privateKey: PEM, installationId: '77', fetchImpl: gh.fetchImpl, now: () => T0 });
  const tokens = await Promise.all([auth.token(), auth.token(), auth.token()]);
  assert.deepEqual(tokens, ['ghs_77_1', 'ghs_77_1', 'ghs_77_1']);
  assert.deepEqual(gh.calls.map(c => c.path), ['/app/installations/77/access_tokens'], 'a given installation is not looked up');
});

test('an App on several accounts needs GITHUB_APP_INSTALLATION_ID, and a refusal from GitHub is an error', async () => {
  const two = fakeGitHub({ clock: () => T0, installations: [{ id: 1, account: { login: 'a' } }, { id: 2, account: { login: 'b' } }] });
  await assert.rejects(createGitHubAuth({ appId: '1', privateKey: PEM, fetchImpl: two.fetchImpl, now: () => T0 }).token(),
    /2 installations \(a \(1\), b \(2\)\); set GITHUB_APP_INSTALLATION_ID/);
  const refused = fakeGitHub({ clock: () => T0, status: 401 });
  await assert.rejects(createGitHubAuth({ appId: '1', privateKey: PEM, fetchImpl: refused.fetchImpl, now: () => T0 }).token(), /GitHub App 1: GET .*: 401/);
});

test('a token is used as it is, and no credential means a dry run', async () => {
  const fetchImpl = async () => { throw new Error('a token needs no call'); };
  const t = createGitHubAuth({ token: ' ghp_test ', fetchImpl });
  assert.equal(t.mode, 'token');
  assert.equal(await t.token(), 'ghp_test');
  const none = createGitHubAuth({ fetchImpl });
  assert.equal(none.mode, 'none');
  assert.equal(await none.token(), '');
});

test('the settings are checked at the start', () => {
  assert.throws(() => createGitHubAuth({ token: 't', appId: '1', privateKey: PEM }), /either GITHUB_TOKEN or the GitHub App/);
  assert.throws(() => createGitHubAuth({ appId: '1' }), /needs both/);
  assert.throws(() => createGitHubAuth({ privateKey: PEM }), /needs both/);
  assert.throws(() => createGitHubAuth({ appId: 'my-app', privateKey: PEM }), /must be the App ID, a number/);
  assert.throws(() => createGitHubAuth({ appId: '1', privateKey: PEM, installationId: 'x' }), /INSTALLATION_ID must be a number/);
  assert.throws(() => createGitHubAuth({ appId: '1', privateKey: 'not a key' }), /private key cannot be read/);
});
