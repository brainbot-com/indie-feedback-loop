/* The judge's GitHub credential: a token, or a GitHub App.

   With a token (GITHUB_TOKEN) every call uses it as it is. With a GitHub App
   (GITHUB_APP_ID and its private key), the judge signs a short JSON Web Token
   with the key, exchanges it for an installation token (valid for one hour)
   and reuses that token until five minutes before it expires; the next call
   then gets a fresh one. The installation is found by itself when the App is
   installed on exactly one account (an App installable "Only on this
   account" is); otherwise GITHUB_APP_INSTALLATION_ID names it.

   The token goes to the judge's own calls only: the GitHub API, git fetches
   (as a one-off header) and the board. The model never sees it. */
import crypto from 'node:crypto';

const API = 'https://api.github.com';
const RENEW_BEFORE_MS = 5 * 60 * 1000;

const b64url = data => Buffer.from(data).toString('base64url');

/* The App's JSON Web Token: RS256, issued 60 s in the past (GitHub allows
   for clock drift that way) and valid for 9 minutes (GitHub's limit is 10). */
export function appJwt({ appId, privateKey, nowMs = Date.now() }) {
  const now = Math.floor(nowMs / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(appId) }));
  const signature = crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), privateKey).toString('base64url');
  return head + '.' + body + '.' + signature;
}

/* createGitHubAuth({ token } | { appId, privateKey, installationId? })
   -> { mode, describe(), token() }. mode is 'token', 'app' or 'none' (no
   credential: the judge runs dry). token() resolves to the token to send;
   with an App it may call GitHub, and it throws when GitHub refuses.
   privateKey is the PEM text. fetchImpl and now are for tests. */
export function createGitHubAuth({ token = '', appId = '', privateKey = '', installationId = '', fetchImpl = fetch, now = Date.now } = {}) {
  token = String(token).trim();
  appId = String(appId).trim();
  installationId = String(installationId).trim();
  if (token && (appId || privateKey)) throw new Error('set either GITHUB_TOKEN or the GitHub App (GITHUB_APP_ID and GITHUB_APP_KEY_FILE), not both');
  if (!appId !== !privateKey) throw new Error('a GitHub App needs both GITHUB_APP_ID and GITHUB_APP_KEY_FILE');
  if (appId && !/^\d+$/.test(appId)) throw new Error('GITHUB_APP_ID must be the App ID, a number');
  if (installationId && !/^\d+$/.test(installationId)) throw new Error('GITHUB_APP_INSTALLATION_ID must be a number');

  if (token) return { mode: 'token', describe: () => 'a token', token: async () => token };
  if (!appId) return { mode: 'none', describe: () => 'none', token: async () => '' };

  let key;
  try { key = crypto.createPrivateKey(privateKey); }
  catch (e) { throw new Error('the GitHub App private key cannot be read (expected the .pem file GitHub generated): ' + e.message); }

  async function asApp(method, path) {
    const res = await fetchImpl(API + path, {
      method,
      headers: { Authorization: 'Bearer ' + appJwt({ appId, privateKey: key, nowMs: now() }), Accept: 'application/vnd.github+json',
                 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'indie-feedback-loop' },
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`GitHub App ${appId}: ${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
    return JSON.parse(text);
  }

  /* the installation: given, or the App's only one */
  let installation = installationId || null;
  async function findInstallation() {
    if (installation) return installation;
    const list = await asApp('GET', '/app/installations?per_page=100');
    if (list.length !== 1) {
      const accounts = list.map(i => `${i.account && i.account.login} (${i.id})`).join(', ') || 'none';
      throw new Error(`GitHub App ${appId} has ${list.length} installations (${accounts}); set GITHUB_APP_INSTALLATION_ID`);
    }
    installation = String(list[0].id);
    return installation;
  }

  /* the current installation token; concurrent callers share one request */
  let current = null;   /* { token, expiresAt (ms) } */
  let pending = null;
  async function fresh() {
    const id = await findInstallation();
    const got = await asApp('POST', `/app/installations/${id}/access_tokens`);
    if (!got.token || !got.expires_at) throw new Error(`GitHub App ${appId}: no token in the answer`);
    current = { token: got.token, expiresAt: Date.parse(got.expires_at) };
    return current.token;
  }
  async function getToken() {
    if (current && current.expiresAt - now() > RENEW_BEFORE_MS) return current.token;
    if (!pending) pending = fresh().finally(() => { pending = null; });
    return pending;
  }

  return {
    mode: 'app',
    describe: () => `GitHub App ${appId}` + (installation ? `, installation ${installation}` : ''),
    token: getToken,
  };
}
