# CI and hosting

GitHub Actions runs `.github/workflows/ci.yml` on pull requests, pushes to
`main`, and manual dispatches. Node.js 22 and pnpm from `packageManager` are
used with a frozen dependency lockfile.

The build job checks test types, runs unit tests, and creates the production
bundle (including application type checking). Browser jobs run smoke and E2E
tests across desktop Chromium, Firefox, WebKit, and both mobile profiles.
An additional production-bundle job verifies offline launches and local settings
with `playwright.offline.config.ts` before deployment.
Playwright reports and failure traces are retained for seven days. Visual and
performance suites remain explicit local checks because they depend on the
rendering environment and hardware.

After all checks succeed on `main`, the deployment job publishes the exact
build artifact to Cloudflare Pages. Pull requests do not deploy.

## One-time GitHub setup

Push this repository to GitHub, then configure these repository Actions secrets:

- `CLOUDFLARE_ACCOUNT_ID`: the account containing the `stellune` Pages project.
- `CLOUDFLARE_API_TOKEN`: a token scoped to that account with Cloudflare Pages Edit.

The workflow uses the `production` GitHub environment. Configure environment
protection rules there if required. Never commit tokens or local Wrangler
credentials. Missing credentials fail the deployment job with a clear message.

See the [Cloudflare CI guide](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/).

## Manual deployment

The existing direct-upload project is `stellune`, with production branch `main`:

```text
pixi run pnpm exec wrangler whoami
pixi run pnpm deploy
```

If authentication is unavailable, run `pixi run pnpm exec wrangler login`.
The production URL is https://stellune.pages.dev.

To list deployment history or select a previous deployment in the Cloudflare
dashboard for rollback:

```text
pixi run pnpm exec wrangler pages deployment list --project-name stellune
```
