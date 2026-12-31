# Discord Tickets Bot

A Discord support-ticket bot using **Components V2** (`flags: 32768`): a four-category ticket panel, category-specific modals, numbered private ticket channels, claiming, closing, and 72-hour auto-close that survives bot restarts.

## Features

- **Panel command**: `/sendpanel` posts the Support Center panel with a select menu for **General Support**, **Role Support**, **Reports**, and **Appeals**.
- **Role creation**: `/crs` creates every role listed in the Role Support ticket modal (Affiliations, Visits, Industry & Recognition, Community & Private) as real server roles, skipping any that already exist, then lists created and existing roles.
- **Modals**:
  - General Support: issue description (required, with the subheading "Please include all possible details for full assistance.") + associated usernames (optional).
  - Role Support: static proof notice + four optional checkbox groups covering Roblox Affiliations, Roblox Visits, Industry & Recognition, and Community & Private roles.
  - Reports: report-type dropdown + three optional long-answer fields (user, community, other); the "something else" field shows `I'm too cool for this server...` as placeholder text.
  - Appeals: punishment, why it was received, why it should be revoked (all required).
- **Ticket channels**: created in the `TICKETS` category, named `<category>-<number>` using persistent per-category counters (`reports-3`, `reports-24`, `appeals-12`, ...). Opening a ticket replies ephemerally with `Your ticket is ready: #channel`.
- **Ticket message**: pings the opener and staff role, shows a category header, success notice, and a **Ticket Questions** container with the submitted answers. Empty or optional blank answers render as `N/A`.
- **Claiming**: click **Claim** or run `/claim` on an unclaimed ticket. The ticket message gets `Claimed by <@user>` and the buttons switch to a disabled **Claimed by** button plus a red **Close ticket** button.
- **Closing**: click **Close ticket** or run `/close`, fill in the outcome modal, and the bot posts the closure notice, disables the ticket buttons, and locks the channel so the opener can read but no longer send messages while staff can still talk.
- **72-hour auto-close**: a background scheduler runs every minute and closes any ticket with no non-bot activity for 72 hours. It posts `Ticket closed automatically.` with the inactivity reason, disables the buttons, and applies the same closed permissions. `lastActivityAt` is persisted to disk, so restarts do not reset the timer.
- **Randomized IDs**: panel select menu IDs, option values, claim/close button IDs, modal IDs, and field IDs are randomly generated. The panel's option-value-to-category mapping is persisted, and panel option values also carry a self-describing category token, so a panel keeps opening the right modal even if the host redeploys and wipes `data/store.json`. Older `select_*` panels still resolve through the stored mapping; re-run `/sendpanel` once after updating to replace panels whose stored mapping was already lost.
- **Persistence**: atomic JSON store at `data/store.json` (counters, tickets, panel mappings). Corrupt files are backed up automatically. When a ticket channel is deleted, its stored ticket record is removed immediately; missing channels found by the idle sweep are cleaned up too.
- **Single instance**: a heartbeat lock at `data/bot.lock` stops a second bot process on the same host from connecting with the same token. A second process exits immediately with `Another bot instance is already running (pid ..., host ...)` instead of racing for Discord interactions.

## Configuration

Defaults already match the target server, and can be overridden with environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `DISCORD_TOKEN` | _(required)_ | Bot token from the Discord Developer Portal. `BOT_TOKEN` / `TOKEN` also work. |
| `GUILD_ID` | `1587154022496735456` | Server where slash commands are registered and handled. |
| `TICKETS_CATEGORY_ID` | `1588019086418378875` | Category where ticket channels are created. |
| `STAFF_ROLE_ID` | `1587997730192761083` | Staff role pinged on new tickets and allowed to claim/close. |
| `DATA_FILE` | `./data/store.json` | Persistent store path. |

Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN`.

## Local setup

Requires Node.js 18 or newer.

```bash
npm install
cp .env.example .env
# edit .env and set DISCORD_TOKEN
npm start
```

On first startup the bot registers `/sendpanel`, `/claim`, `/close`, and `/crs` as guild commands in `GUILD_ID`.

## Discord setup checklist

1. Create the application at the [Discord Developer Portal](https://discord.com/developers/applications), add a bot, and copy its token into `DISCORD_TOKEN`.
2. No privileged intents are required; the bot only requests **Guilds** and **Guild Messages**.
3. Invite the bot with the `bot` and `applications.commands` scopes.
4. Grant the bot role these permissions in the server:
   - View Channels
   - Send Messages
   - Read Message History
   - Manage Channels
   - Manage Roles (needed to edit channel permission overwrites)
   - Embed Links
   - Attach Files
   - Use External Emojis
5. Ensure the bot's role sits above the `@everyone` role and the ticket category exists with ID `1588019086418378875`.
6. Run `/sendpanel` in the channel where the panel should live.

## Deploying on bot-hosting.net

1. Push this repository to GitHub or upload its files to a bot-hosting.net server (exclude `node_modules/` if uploading manually).
2. In the bot-hosting.net panel, select **Node.js 18+**.
3. Set the startup/install command:
   - Install: `npm install`
   - Start / main file: `npm start` or `node index.js`
4. Add the environment variable `DISCORD_TOKEN` with the bot token (and optionally the overrides above).
5. Start the server. Watch the console for `Logged in as ...` and `Registered 3 slash commands in guild ...`.
6. Do not delete `data/store.json` between restarts — it keeps ticket counters, panel mappings, open/closed ticket records, and the 72-hour activity timestamps. Keep `data/` writable so the single-instance lock (`data/bot.lock`) can be created.
7. If logs show `was already acknowledged elsewhere` or repeated gateway disconnects, more than one process is using the token. Stop every running process for the server, confirm startup logs contain exactly one `Acquired instance lock` + `Logged in as` block for one pid, then start it again. The lock prevents a second new-code process from connecting; a pre-lock zombie process must be stopped from the host panel.

## Commands

| Command | Where | Behavior |
| --- | --- | --- |
| `/crs` | Any text channel | Creates the Role Support roles listed in the ticket panel, skipping any that already exist, and lists the results. Staff only. |
| `/sendpanel` | Any text channel | Posts the Components V2 ticket panel. Staff only (staff role or Manage Server/Administrator). |
| `/claim` | Inside an unclaimed ticket | Claims the ticket for the invoking staff member and updates the ticket message. |
| `/close` | Inside an open ticket | Opens the outcome modal; submitting closes the ticket. |

## How ticket numbering works

Counters live in `data/store.json` under `counters` and increment per category (`support`, `roles`, `reports`, `appeals`). If channel creation fails, the counter is rolled back. A failed message send deletes the incomplete channel and rolls back the counter.

## Tests

```bash
npm test
```

The suite covers random ID shapes, store persistence/rollback/pruning, payload/modal structure and Discord limits, answer formatting, ticket open/claim/close flows, permission locks, button disabling, the 72-hour auto-close scheduler, and restart persistence.
