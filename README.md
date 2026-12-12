# VibeMarket

**English** · [Русский](README.ru.md)

An autonomous market for free, open-source apps. No ads, banners or trackers. Part of OpenCraft Hub.

Live site: https://nickgbar.github.io/VibeMarket/

[![VibeMarket: the Today page, collections, the top chart and an app page](media/demo-en.webp)](https://nickgbar.github.io/VibeMarket/en/)

[![PhotoCraft page in VibeMarket](media/app-page-en.webp)](https://nickgbar.github.io/VibeMarket/en/app/photocraft/)

The market runs without a server and without day-to-day moderators. The site is hosted on GitHub Pages. Developers submit apps through GitHub, the community votes with reactions, and a robot in GitHub Actions publishes, promotes and removes apps by the rules in `rules.json`.

## What's inside

| File | What it is |
| --- | --- |
| `index.html` | The whole market page, no build step and no dependencies. Russian is built into it |
| `locales/` | Site translations into English, Spanish and Chinese |
| `catalog.json` | Data from the robot: stars, download files, sandbox, voting, hidden apps |
| `rules.json` | The rules the robot follows |
| `scripts/robot.mjs` | The robot |
| `scripts/robot-i18n.mjs` | Robot replies and form field labels in every language |
| `scripts/downloads.mjs` | Sorts release files by system and processor for the Get button |
| `scripts/scout.mjs` | The scout: finds new open-source apps on GitHub every week |
| `scripts/build-site.mjs` | Builds the site for GitHub Pages: a page for every app in four languages and `sitemap.xml` |
| `scripts/github.mjs` | GitHub API requests shared by the robot and the scout |
| `scripts/translate.mjs` | Translation of new finds into the site languages through the Claude API |
| `scripts/mcp.mjs` | MCP server for AI agents, see below |
| `scripts/check-locales.mjs` | Checks translations against the Russian source |
| `.github/workflows/robot.yml` | Runs the robot and publishes the site |
| `.github/workflows/scout.yml` | Runs the scout once a week |
| `test/robot/` | Robot and scout tests against a fake GitHub API |
| `test/mcp/` | MCP server tests |
| `.github/ISSUE_TEMPLATE/` | Submission and report forms in four languages |
| `server.mjs` | Optional server for signing in with GitHub, see below |

## How an app gets into the market

1. The author adds the `vibemarket` topic to their repository and publishes a release. Only people with rights to a repository can set its topics, so nobody can submit someone else's project.
2. In the Sandbox section the author clicks «Submit an app» and fills in the form. It opens an already filled-in submission on GitHub in the site's language; the author ticks three confirmations and submits it.
3. The robot checks the submission within a few minutes and replies with a comment in the language of the form. If something is wrong, the author fixes the submission or the repository. The robot rechecks open submissions about once an hour, and when a repository is too young it names the date the condition will be met.
4. The community votes 👍 or 👎 on the submission. Voting lasts 14 days, and while it's open the submission is shown on the site's «Voting now» shelf.
5. If there are enough votes, the robot adds the app to the sandbox, closes the submission and republishes the site.
6. After 90 days, an app with 500 stars and no reports is moved to its regular category on the main page. It keeps its «Third-party» badge.

All numbers come from `rules.json`.

## Rules

| Key | Meaning | Current value |
| --- | --- | --- |
| `repo.minAgeDays` | Minimum repository age, days | 7 |
| `repo.requireRelease` | At least one release is required | yes |
| `repo.requireTopic` | Topic that proves rights to the repository | `vibemarket` |
| `repo.allowForks` | Accept forks | no |
| `repo.licenses` | Allowed licenses (SPDX) | MIT, Apache-2.0, GPL and other open licenses |
| `voting.days` | Voting period, days | 14 |
| `voting.votesNeeded` | 👍 needed. 👍 − weight×👎 must also be at least this number | 3 |
| `voting.downvoteWeight` | Weight of one 👎 | 2 |
| `voting.voterMinAgeDays` | Minimum voter account age, days | 90 |
| `promotion.minDays`, `promotion.minStars` | When to move an app to the main page | 90 days, 500 stars |
| `reports.toHide` | Reports from different accounts that hide an app | 3 |
| `limits.candidatesPerAuthor` | Submissions one author can have in voting at the same time | 3 |
| `scout.topics` | GitHub topics the scout searches | `desktop-app`, `electron-app`, `tauri-app` and others |
| `scout.minStars` | Minimum stars for a find | 1000 |
| `scout.releaseWithinDays` | The latest release must be no older than this, days | 365 |
| `scout.perRun` | Finds per run | 5 |
| `scout.skip` | Repositories the scout never suggests | none |

Votes from the submission author, from accounts younger than the threshold, votes cast before voting started, and a 👍 together with a 👎 from the same person don't count. If the author changes the repository in the submission, voting starts over.

## Reports and the emergency stop

- **Reports.** Every app page has a «Report this app» link. It opens the report form in the site's language with the repository already filled in. Once an app collects `reports.toHide` open reports from different accounts older than 90 days, the robot hides it from all shelves, search and pages. As soon as a maintainer closes the reports, the app comes back on its own.
- **The `blocked` label.** Put it on an app's submission and the robot removes the app on its next run. Only people with rights to the market repository can set labels. To bring the app back, the author reopens the submission and it goes through voting again.
- **Daily re-check.** Once a day the robot re-checks published apps. If a repository is deleted, made private, archived or switches to a non-open license, the app is removed and the submission gets a comment explaining why.

## Downloads

The Get button downloads the app with one click, straight from the project's GitHub releases.

1. **The robot sorts the files.** Every hour it reads the latest releases of every app and sorts the files by name (`scripts/downloads.mjs`). The extension gives the system: `.dmg` is macOS, `.msi` and `.exe` are Windows, `.AppImage` and `.deb` are Linux, `.apk` is Android. Words in the name give the processor: `arm64` and `aarch64`, `x64` and `x86_64`, `universal`. Checksums, signatures, server and command-line builds are dropped. Installers come before archives. The result goes to `catalog.json` with the size and SHA-256 of every file.
2. **The page picks a file.** The browser reports the system, and Chrome and Edge also report the processor. Safari and Firefox don't, so a Mac gets the universal or Apple Silicon build with an Intel link next to it, and Windows gets x64.
3. **The button says what it will do.** «Get» downloads the file. «Open» opens the web version. «Website» and «GitHub» lead to the project's download page when its releases have no ready-made files. The app page lists every file by system with its size and SHA-256.

`downloads.skip` in `rules.json` lists repositories whose release files aren't the app itself, such as a framework's command-line tool. `downloads.tags` keeps only matching releases when a repository publishes several products. Links to official download pages and web versions are in `LINKS` in `index.html`.

## Scout: new apps for the catalog

Once a week the scout (`scripts/scout.mjs`) searches GitHub for free open-source apps that aren't in the catalog yet. A find must:
- have one of the topics from `scout.topics` and at least `scout.minStars` stars;
- have an open license from `repo.licenses`;
- have a release no older than `scout.releaseWithinDays` days;
- have ready-made files for the Get button, found by the same release sorting the button uses.

For every find the scout opens an issue labeled `scout` with the card fields already filled in. It builds the name from the repository name and guesses the category from its topics and description.

1. **Check the fields.** Edit them right in the issue description if needed.
2. **Add the `approved` label.** On its next run the robot adds the app to its category on the main page, comments with a link to its page and closes the issue. Approved finds have no «Third-party» badge: the maintainer picked them.
3. **Or close the issue** if the app doesn't fit. The scout won't suggest it again.

An approved find is removed with the `blocked` label, and the daily re-check applies to it just like to sandbox apps. You can also add an app by hand: open an issue with the same fields and add the `scout` and `approved` labels.

### Translating finds

A find's description comes from GitHub, usually in English. The robot can translate it into all four site languages right away (`scripts/translate.mjs`): it sends the name and both descriptions to the Claude API and saves the answer to `catalog.json` → `i18n`. The page, the app pages and the MCP servers then show the text in the visitor's language.

Translation is off until you add the repository secret `ANTHROPIC_API_KEY` (**Settings → Secrets and variables → Actions → Secrets**). Without it nothing changes: new finds keep the English text. A key is created in the [Claude Console](https://platform.claude.com/); the API is paid per use, and one find is a single short request. The model is `claude-opus-5-5` by default; a cheaper one can be set in the repository variable `VIBEMARKET_TRANSLATE_MODEL` (for example `claude-haiku-5-5`).

The robot translates up to 5 finds per run and retries a failed one after a week. A hand-written translation (`PICK_RU` in `index.html` and `picks` in `locales/*.json`) always wins over the robot's.

## Pages for search engines

The site is one page, but on GitHub Pages every app also gets its own address in every language, such as `en/app/zed/` or `ru/app/zed/`. `scripts/build-site.mjs` builds them on every deploy. Each page has its own title and description, `hreflang` links to the other languages, schema.org markup and the app's text, so a search engine sees it even without JavaScript. The script on the page then turns it into the regular interface. Links inside the site lead to these addresses. The root address picks the visitor's language. Old links like `#app-zed` still work.

`index.html` in the repository stays a single file. Without the build (local file, `server.mjs`, previews) apps open at `#app-zed` as before.

To get the site indexed faster, add it to Google Search Console and Yandex Webmaster and submit `sitemap.xml`. To verify the site, put the verification HTML file (`google….html`, `yandex_….html`) in the root of the repository and the build copies it to the root of the site. Or put the meta tag codes into the repository variables `GOOGLE_SITE_VERIFICATION` and `YANDEX_VERIFICATION` (**Settings → Secrets and variables → Actions → Variables**), and the build adds them to the home page. Search engines only read `robots.txt` at the root of the domain, so a project site doesn't have one: submit the sitemap by hand.

### Free alternatives to paid apps

People ask search engines and AI assistants things like «a free alternative to Photoshop». Every paid product the catalog replaces (47 so far: Photoshop, Notion, 1Password, Figma, Slack…) gets its own page in every language, for example [`en/alternatives/adobe-photoshop/`](https://nickgbar.github.io/VibeMarket/en/alternatives/adobe-photoshop/): a direct answer with the most popular replacement, a card for each app with direct links to release files, a comparison table and questions and answers with `ItemList` and `FAQPage` markup. The list of all of them is at [`en/alternatives/`](https://nickgbar.github.io/VibeMarket/en/alternatives/), and the market's footer links to it. The pages are static, without the market's script, so search engines and AI assistants see them whole. Each one has an `index.md` next to it, and `llms.txt` lists them. The pages come from the «replaces» lists of the apps, so a new replacement in the catalog gets its page automatically.

### IndexNow: Bing and Yandex find out right away

ChatGPT search relies mostly on Bing, and Alice on Yandex. Both support [IndexNow](https://www.indexnow.org): after every deploy `scripts/indexnow.mjs` tells them which pages are new or changed, so new pages reach AI assistants in days instead of months. No accounts are needed: the key file in the root of the site (`83ea3efa41cb102f21fa0be9c7f98ffa.txt`) proves the notification comes from the owner. The build stores a fingerprint of each page's meaning in `indexnow.json` (text, files and links, not the stars that change every hour), and the deploy compares it with the fingerprints of the site that is still live. A failed notification doesn't stop the deploy.

To get the whole site into Bing, add it in [Bing Webmaster Tools](https://www.bing.com/webmasters): it can import the site from Google Search Console in one click.

## For AI agents (MCP)

VibeMarket has its own MCP server, `scripts/mcp.mjs`. An AI agent such as Claude Code, Claude Desktop or Cursor can use it to search the catalog, find free replacements for paid products and download the right installer for the computer it runs on.

Claude Code:

```
claude mcp add vibemarket -- npx -y vibemarket-mcp
```

Claude Desktop, Cursor and other clients, in the `mcpServers` section of their settings:

```json
{ "mcpServers": { "vibemarket": { "command": "npx", "args": ["-y", "vibemarket-mcp"] } } }
```

The server is published on npm as [`vibemarket-mcp`](https://www.npmjs.com/package/vibemarket-mcp) and in the official [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.NickGBar/vibemarket`, so MCP clients with a server search can find it there. `server.json` holds the registry entry; its version must match `package.json` and the server, and `npm test` checks that.

| Tool | What it does |
|---|---|
| `find_alternative` | Free replacements for a product: «Notion», «Photoshop», «Slack» |
| `search_apps` | Search by keywords, category, platform or collection |
| `get_app` | Description, platforms, license, links, and files with sizes and SHA-256 |
| `recent_updates` | Apps with new releases |
| `list_collections` | The «Instead of …» collections and the categories |
| `download_app` | Downloads the installer for this computer from the app's GitHub release and checks its SHA-256 |

The server runs on your computer, has no dependencies and needs Node.js 22.9 or newer. It reads `apps.json` from the site: the whole catalog in machine-readable form, which anyone can use. `download_app` saves files to the Downloads folder, never overwrites existing files, only accepts links to the app's own GitHub releases and never runs installers: the user installs the app.

### Remote server: ChatGPT, claude.ai and other web clients

Clients that can't start programs on your computer connect to MCP servers by URL. For them the same server runs on Cloudflare Workers: `worker/index.mjs`, built from the same code as the local one (`scripts/mcp-core.mjs`). Address: `https://vibemarket-mcp.nickgbar.workers.dev/mcp`, Streamable HTTP, no sign-in.

- **claude.ai**: Settings → Connectors → Add custom connector, paste the address.
- **ChatGPT**: turn on Developer mode in the settings, add a connector with the address and no authentication.
- **Claude Code** without Node.js: `claude mcp add --transport http vibemarket https://vibemarket-mcp.nickgbar.workers.dev/mcp`.

It has the same tools except `download_app`: a remote server can't save files on your computer, so `get_download_links` gives direct links to the app's GitHub releases with sizes, SHA-256 and install hints instead. `search` and `fetch` return the catalog in the format ChatGPT search expects. The server only reads the public `apps.json`: no keys, accounts or storage. The free Cloudflare plan allows 100,000 requests a day.

Deploying your own copy takes a free Cloudflare account and two commands:

```
npx -y wrangler@4 login
npm run worker:deploy
```

`npm run worker:dev` starts it locally on http://localhost:8787 in the same runtime as Cloudflare, and `npm test` checks it without the network.

### Without MCP: llms.txt and Markdown pages

Agents that only read the web get machine-friendly versions of the site, generated by `scripts/build-site.mjs`:

- [`llms.txt`](https://nickgbar.github.io/VibeMarket/llms.txt) (the [llmstxt.org](https://llmstxt.org) format): what the market is, how to help a user get an app, and every app by collection and category.
- `index.md` next to every app page, for example [`/en/app/localsend/index.md`](https://nickgbar.github.io/VibeMarket/en/app/localsend/index.md): description, what it replaces, and the latest release files with direct links, sizes and SHA-256.
- Every page links to `apps.json` and to its Markdown version with `<link rel="alternate">`.

### Apps that work with AI agents

Some apps ship their own MCP server from their authors, so an agent can work inside them: the seven ArtCraft apps, draw.io, Excalidraw, Penpot, ComfyUI and Bitwarden. Their cards carry an «AI agent» mark, and the app page shows how to connect the server to Claude Code, with a copy button. Third-party MCP wrappers don't count: their code isn't reviewed by the app's authors. The list lives in `AGENT` in `index.html`, goes to `apps.json`, and `search_apps` with `agent: true` finds these apps.

## Languages

The site, the GitHub forms and the robot's replies are available in Russian, English, Spanish and Chinese.

**The site.** The language switcher is in the header, and the choice is remembered in the browser. On the first visit the language comes from the browser settings; if it isn't one of these four, the site opens in English.

- Russian is built into `index.html`: interface strings are in the `<script type="application/json" id="i18n-ru">` block, catalog texts are in the `CATS`, `APPS` and `DETAILS` data. That's why the page opens instantly and works even as a plain file.
- The other languages live in `locales/en.json`, `locales/es.json` and `locales/zh.json`, and the page loads them when selected. Each file has a `ui` section with the same keys as the Russian block, `cats` with categories, and `apps` with descriptions, full texts and screenshot captions for every app in the catalog.
- Plural forms are objects keyed by `Intl.PluralRules` categories: `one` and `other` for English, plus `many` for Spanish, and just `other` for Chinese.
- Translations are inserted into the page as is, so HTML is not allowed in them.

**GitHub forms.** Each form has a version in every language: `submit-app.yml` (Russian), `submit-app-en.yml`, `submit-app-es.yml`, `submit-app-zh.yml`, and the same for `report-app*.yml`. The site opens the version in the visitor's language. Fields have the same ids in every version, and category, color and platforms are accepted both as ids (`work`, `green`, `web`) and as names in any of the four languages.

**The robot** detects the submission's language from the field labels and replies in it. Its texts and the form labels are in `scripts/robot-i18n.mjs`.

Only sandbox app texts are not translated: their authors write them.

Check the site translations against the Russian source:

```bash
npm run locales
```

The script reports missing and extra keys, wrong `{name}`-style variables, missing plural forms, missing app texts and HTML in translations. In GitHub Actions it runs before every deployment and prints warnings without blocking the deployment.

To add a language:

1. Copy `locales/en.json` to `locales/<code>.json` and translate it. Add the code to `LANGS` and to the `<select id="lang">` list in `index.html`.
2. Add `submit-app-<code>.yml` and `report-app-<code>.yml` forms.
3. Add the field labels to `FORM_LABELS` and the robot texts to `MESSAGES` in `scripts/robot-i18n.mjs`.

## What the robot can't do

- Check an app's security: malicious code with a good license passes every rule. That's why the site shows a warning, and the `blocked` label exists for emergencies.
- Check that an app is really free: the author confirms that.
- Fully protect voting from account farms: the account age threshold makes manipulation harder but doesn't rule it out.

Legally, the owner of the repository is responsible for the market's content. Automation doesn't change that.

## Running on GitHub

One-time setup:

1. Push the code to the repository's `main` branch.
2. Open **Settings → Pages** in the repository and set **Source** to **GitHub Actions**.
3. Open **Actions → Робот VibeMarket → Run workflow**, or wait for the next scheduled run.

The robot runs every hour, on every Issues event, on every push to `main`, and manually. Runs are queued one at a time. If a run drops out of the queue, the next scheduled run catches up: the robot re-reads all open submissions every time.

GitHub disables schedules in public repositories after 60 days without activity. The robot commits `catalog.json` whenever star counts change, so a live catalog always has activity.

The scout runs on Mondays and manually: **Actions → Разведчик VibeMarket → Run workflow**.

### Robot security

- The robot reads submission texts through the API and never passes them to a shell. The only thing the shell runs is `scripts/robot.mjs` from the `main` branch.
- Catalog entries are built from validated fields, never copied from the author's files. The robot never runs code from submitted repositories.
- Voting metadata is kept in the robot's own comment, and the robot only trusts comments by `github-actions[bot]`, so nobody can fake when voting started.
- Workflows have minimal permissions, and third-party actions are pinned to commit hashes.
- The page escapes all data from `catalog.json` as untrusted, and accepts download links only to the releases of the same repository on github.com.
- Repository descriptions the scout puts into issues are untrusted too. They go in as a single line, without HTML comments and without @mentions, so nobody can slip in extra form fields or fake the scout's marker.

## Local development

- Open `index.html` in a browser: the page works without a server, using the catalog snapshot built into it.
- `GH_TOKEN=$(gh auth token) npm run robot`: a full robot run without writing to GitHub. Only `catalog.json` on disk changes.
- `npm run stars`: update the star snapshot built into `index.html`. It's used when `catalog.json` is unavailable.
- `npm run locales`: check translations against the Russian source.
- `npm test`: robot, scout, translation of finds, site build (replacement pages, IndexNow) and both MCP servers, against a fake GitHub API, a fake Claude API client and fake IndexNow, no network needed.
- `npm run mcp`: start the MCP server from the repository, for example to connect a local copy to an agent.
- `npm run worker:dev`: start the remote MCP server locally in the Cloudflare runtime.
- `GH_TOKEN=$(gh auth token) npm run scout`: show what the scout would find right now, without opening issues.
- `npm run site`: build the site into `_site/` the way GitHub Pages gets it.

## Optional server: signing in with GitHub

The market doesn't need a server. But if you run `server.mjs`, the site gets:

- signing in with GitHub, with an avatar and username in the header;
- a Star button on app pages that stars and unstars the project right on GitHub;
- a «Your stars» shelf and badges on cards;
- star counts refreshed through the GitHub API on the user's behalf.

No dependencies, Node.js 22.9 or newer is required.

```bash
npm start
```

### Setup

1. Create a GitHub App: https://github.com/settings/apps/new
   - **Homepage URL**: `http://localhost:3000`.
   - **Callback URL**: `http://localhost:3000/auth/callback`.
   - **Webhook**: uncheck **Active**.
   - **Permissions → Account permissions → Starring**: `Read and write`. No other permissions are needed.
   - **Where can this GitHub App be installed?** `Only on this account` to try it yourself, `Any account` so other people can sign in.
2. Copy the **Client ID** and generate a **client secret**.
3. Create `.env` from the example and paste both values into it:

   ```bash
   cp .env.example .env
   ```

A GitHub App is used instead of an OAuth App because an OAuth App would need write access to all of the user's public repositories (`public_repo`) just to star projects.

How the server works:

- The GitHub token lives only in server memory; the browser gets a session cookie with `HttpOnly` and `SameSite=Lax`. Sign-in is protected with `state` and PKCE, and the token is revoked on sign-out.
- The page still doesn't contact third-party sites, except the GitHub API in the submission form. The CSP allows only the page's own script to run.
- Only apps from the catalog and the sandbox can be starred.
- Sessions are kept in memory, so you need to sign in again after a restart.
- Your own domain needs HTTPS. Set `BASE_URL=https://your-domain` and update the URLs in the GitHub App settings.

## License

VibeMarket's code and texts are released under the [MIT License](LICENSE). Apps in the catalog and the sandbox belong to their authors and are distributed under their own licenses, which are shown on their cards.

**Disclaimer.** Every app in the catalog, the collections and the sandbox is third-party software made and released by its own authors, not by VibeMarket. VibeMarket, its site, `catalog.json` and `apps.json`, both MCP servers (the npm package and the remote server) and all information and download links they provide are provided “AS IS”, without warranty of any kind, express or implied. VibeMarket and its contributors are not responsible for the security, operation or content of third-party software, or for any damage caused by installing or using it. Check the source code, the author and the license before installing.
