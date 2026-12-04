# The feedback judge on a droplet

One judge serves every Indie Box app. It listens behind Caddy (HTTPS) on a
subdomain; apps post reports to `https://<subdomain>/feedback`.

## Once

1. A droplet with Docker (Ubuntu 24.04, 2 GB RAM is enough: the model runs at
   Anthropic, the judge only reads code). Firewall: 22, 80, 443.
   ```
   ufw allow 22 && ufw allow 80 && ufw allow 443 && ufw enable
   ```
2. DNS: an A record for the subdomain pointing at the droplet.
3. The code and the data folder:
   ```
   git clone https://github.com/brainbot-com/indie-feedback-loop /opt/indie-feedback-loop
   mkdir -p /srv/indie-feedback-loop
   cd /opt/indie-feedback-loop
   cp deploy/.env.example deploy/.env    # fill it in
   ```
   With an override (testing on a fork), put the JSON file under
   `/srv/indie-feedback-loop/` and set `APPS_OVERRIDE` to its path.
   With a GitHub App (see `.env.example`), copy its private key there too and
   set `GITHUB_APP_ID` and `GITHUB_APP_KEY_FILE`:
   ```
   install -m 600 <downloaded>.pem /srv/indie-feedback-loop/github-app.pem
   ```
4. Build the runner image the judge starts per report, then start it all:
   ```
   docker build -f judge/Dockerfile.runner -t indie-feedback-runner:latest judge
   cd deploy && docker compose up -d --build
   ```
5. Check: `curl https://<subdomain>/health` answers
   `{"ok":true,...,"dryRun":false}` once the GitHub App or `GITHUB_TOKEN` is
   set. With an App, `docker compose logs judge` shows `GitHub: GitHub App
   <id>, installation <n>, token ok` at the start.

## Each app

Point the app at the judge, with the same secret and its registry id. For
indie-chat (Compose or `.env`):

```
FEEDBACK_WEBHOOK_URL=https://<subdomain>/feedback
FEEDBACK_WEBHOOK_SECRET=<FEEDBACK_SECRET>
FEEDBACK_APP_ID=indie-chat
```

## Updating

```
cd /opt/indie-feedback-loop && git pull
docker build -f judge/Dockerfile.runner -t indie-feedback-runner:latest judge
cd deploy && docker compose up -d --build
```

Reports, verdicts and the pi logs stay under `/srv/indie-feedback-loop/reports/`.
