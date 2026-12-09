# Wealthsimple Sync for Wealthfolio

Syncs your Wealthsimple accounts and activities into [Wealthfolio](https://wealthfolio.app): trades, dividends, interest, deposits, card spending, transfers and more. Runs inside Wealthfolio, on your device or your own server.

> **Unofficial.** This add-on is not affiliated with or endorsed by Wealthsimple or Wealthfolio. It uses the same private API as the Wealthsimple web app. Wealthsimple can change that API at any time and break the sync. Use it at your own risk.

![Connections page](docs/images/connections.png)

## Features

- One Wealthfolio account for every Wealthsimple account you pick: self-directed and managed investing (TFSA, RRSP, FHSA, non-registered, …), crypto, Cash, HISA and credit card.
- Imports buys, sells, dividends, withholding tax, interest, fees, deposits, withdrawals, card purchases and refunds, internal transfers, currency conversions, crypto transfers, stock splits and bonuses.
- Links both legs of a transfer between two synced accounts, including credit card payments.
- Skips activities it already imported, so you can sync as often as you like.
- Compares Wealthfolio holdings with Wealthsimple positions after each import and lists the differences.
- Syncs in the background every 6 hours while Wealthfolio is open.
- Several logins (for example, one per family member), each in its own account group.
- Read-only access: the add-on cannot trade or move money.

## Requirements

- Wealthfolio 3.13 or newer (desktop or self-hosted web).
- A Wealthsimple login that uses an authenticator app (TOTP) for two-step verification. SMS or email codes are not supported.
- A desktop browser once, to copy a cookie value during setup (see [Connect a login](#connect-a-login)).

## Install

1. Download `wealthfolio-wealthsimple-addon-<version>.zip` from the [latest release](https://github.com/AleksandrZhukov/wealthfolio-wealthsimple-addon/releases/latest).
2. In Wealthfolio open **Settings → Add-ons** and press **Install from File**. Pick the ZIP.
3. Review and approve the permissions. The add-on asks to reach only `api.production.wealthsimple.com` and `my.wealthsimple.com`.
4. Open **Wealthsimple Sync** in the sidebar.

To update, install the new ZIP the same way. Your connections and settings stay.

## Connect a login

You sign in with your Wealthsimple email and **password**, then the code from your **authenticator app**. Setup also needs your browser's Wealthsimple **device id** (a cookie value). The add-on never saves your password or authenticator code.

### 1. Copy the device id

Wealthsimple trusts a login only from a device it already knows. The add-on reuses your browser's device id for this.

1. Open [my.wealthsimple.com](https://my.wealthsimple.com) in a desktop browser and log in.
2. Open the developer tools (F12, or ⌥⌘I on a Mac).
3. Chrome, Edge: **Application → Storage → Cookies → https://my.wealthsimple.com**. Firefox: **Storage → Cookies**. Safari: enable **Show features for web developers** in Settings → Advanced, then **Develop → Show Web Inspector → Storage → Cookies**.
4. Find the cookie named `wssdi` and copy its **value**.

Use the browser where you log in to Wealthsimple normally. If you clear its cookies later, the device id changes, but the add-on keeps working until its saved login expires.

### 2. Add the connection

![Add connection form](docs/images/login.png)

1. Press **Add connection**.
2. Fill in:
   - **Name**: a short label such as `Personal`. It becomes the Wealthfolio account group and the prefix of each account name.
   - **Email** and **Password** of your Wealthsimple login.
   - **Device id**: the `wssdi` value from step 1.
3. Press **Continue**, then enter the code from your authenticator app.
4. Optional: tick **Remember this device for 30 days**. Then logging in again within 30 days does not ask for a code. The add-on saves a Wealthsimple remember-me token for this. It is off by default.
5. Press **Verify**.

### 3. Pick accounts and sync

1. Tick the accounts to sync. Accounts the add-on cannot import yet are shown as "Not supported yet".
2. Check **Sync from**: the first day to import. It defaults to the opening date of the oldest selected account, so the first sync imports the full history.
3. Press **Save and sync now**. The first sync can take a few minutes for accounts with long history.

Add one connection per Wealthsimple login to sync a family. Each login gets its own account group.

## Settings

On the main page:

| Setting                     | What it does                                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Sync now** / **Sync all** | Sync one connection or all of them right away.                                                                                |
| **Sync every (hours)**      | Background sync interval, 1 to 168 hours, default 6. Runs only while Wealthfolio is open. On start, a sync runs if it is due. |
| **Rename**                  | Change the connection name shown in the add-on. Existing Wealthfolio account names stay as they are.                          |
| **Log in again**            | Enter the password and code again when the connection shows **Needs login**.                                                  |
| **Remove**                  | Delete the connection's saved login and settings. Wealthfolio accounts and activities stay.                                   |

On a connection's accounts page:

| Setting               | What it does                                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Account checkboxes    | Which Wealthsimple accounts to sync. Unticking an account stops its sync; its Wealthfolio account and activities stay.     |
| **Sync from**         | The first day to import.                                                                                                   |
| **Save and sync now** | Save the selection and run a sync.                                                                                         |
| **Full re-sync**      | Read every activity again from **Sync from**. Use it after you delete activities by mistake or move **Sync from** earlier. |

The login form also has **Advanced → client_id override**. Leave it empty. It exists in case Wealthsimple changes the web app's client id before a new add-on version is out.

## How sync works

- **Accounts.** Each selected account gets a Wealthfolio account named `<connection name> - <nickname or type>`, for example `Personal - TFSA`, with the Wealthsimple account id as the account number. If an account with that number or name already exists, the add-on reuses it.

  | Wealthsimple account                                | Wealthfolio type |
  | --------------------------------------------------- | ---------------- |
  | Self-directed (TFSA, RRSP, FHSA, non-registered, …) | Securities       |
  | Managed (except private credit and fixed income)    | Securities       |
  | Crypto                                              | Cryptocurrency   |
  | Cash, HISA (Cash TFSA, …)                           | Cash             |
  | Credit card                                         | Credit card      |

- **Window.** Each sync re-reads the last 14 days of every account, so late changes on the Wealthsimple side are picked up. Activities that are still pending are skipped and retried next time.
- **Duplicates.** Every activity carries its Wealthsimple id, and Wealthfolio skips ids it already has. If you delete an imported activity, the next sync imports it again when it is inside the 14-day window or you run **Full re-sync**.
- **Transfers.** When both sides of a transfer are in synced accounts, the two activities are linked as a Wealthfolio transfer. The add-on never removes an existing link: if either activity is already linked to another one, it leaves both as they are and lists the pair under **Transfer link conflicts**.
- **Spending.** New Cash and credit card accounts are ready for Wealthfolio's spending tracker. On standard Wealthfolio, add them in **Settings → Spending** yourself. See [Wealthfolio version notes](#wealthfolio-version-notes).

### Sync results

Press **Results** on a connection to see what the last sync did:

![Sync results](docs/images/sync-results.png)

- Per account: fetched, imported, duplicates (already in Wealthfolio), failed, and skipped rows with a reason.
- **Accounts left out**: selected accounts the add-on could not sync, with the reason.
- **Transfers linked**: transfer pairs linked in this sync.
- **Unpaired transfers**: transfers whose other side is not in a synced account. They stay as deposits or withdrawals.
- **Transfer link conflicts**: transfer pairs not linked because one side is already linked to another activity. Check them in Wealthfolio and fix the link by hand if needed.
- **Changed upstream**: activities whose amount or quantity changed in Wealthsimple after the import. The add-on does not overwrite them; check and fix them by hand.
- **Position differences**: symbols where Wealthfolio holdings differ from Wealthsimple positions. Usually a missing or skipped activity.

## Known limitations

- Options are not supported.
- In-kind transfers from other institutions are skipped. Add them by hand.
- Corporate actions other than splits are listed for manual review.
- Crypto staking rewards are not imported.
- A transfer to another person's Wealthsimple account or to another institution stays as a plain deposit or withdrawal.
- The background sync runs only while Wealthfolio is open.
- Saved logins are not copied by Wealthfolio device sync. A second device shows **Needs login** until you log in there too.

## Troubleshooting

| Message or symptom                                                | What to do                                                                                                                                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "Device id is wrong or missing: paste the wssdi cookie"           | Copy the `wssdi` value again (see [step 1](#1-copy-the-device-id)). Copy only the value, not the name. Log in on my.wealthsimple.com in that browser first.                          |
| "Invalid code"                                                    | Enter a fresh code from the authenticator app. Check that your device clock is correct.                                                                                              |
| The connection shows **Needs login**                              | Press **Log in again**. Wealthsimple ended the saved session, for example after a password change. If you ticked **Remember this device** within the last 30 days, logging in again does not ask for a code. |
| "Wealthsimple blocked the request (Cloudflare). Try again later." | Wealthsimple rate-limited or blocked the request. Wait and try again later.                                                                                                          |
| "Wealthsimple now requires a Cloudflare Turnstile check …"        | Wealthsimple added a bot check that the add-on cannot pass. Login does not work until Wealthsimple removes it or the add-on is updated. Open an issue.                               |
| "Wealthsimple API changed — update the addon"                     | Wealthsimple changed its API. Check for a new release, or open an issue.                                                                                                             |
| A row is listed as failed or skipped                              | The reason is shown next to it. If it looks like a bug, open an issue with the activity type and the reason. Do not post account ids or amounts.                                     |
| Holdings do not match Wealthsimple                                | See **Position differences** in the sync results. Run **Full re-sync** on that connection, then add any skipped activities by hand.                                                  |

Report bugs at [GitHub issues](https://github.com/AleksandrZhukov/wealthfolio-wealthsimple-addon/issues).

## Privacy and security

- The add-on talks only to `api.production.wealthsimple.com` and `my.wealthsimple.com`. Wealthfolio enforces this list. No data goes to the author or any other server.
- It asks Wealthsimple for read-only access (`invest.read trade.read tax.read`). It cannot place trades or move money.
- Your password and authenticator code stay in memory during login and are never saved.
- The refresh token, the device id and, only if you tick **Remember this device**, the 30-day remember-me token are saved in Wealthfolio's secret store: the OS keychain on desktop, the encrypted secret store on a self-hosted server. The short-lived access token is saved only while a sync runs.
- **Remove** on a connection deletes its saved tokens and settings.

Report security issues privately through a [GitHub security advisory](https://github.com/AleksandrZhukov/wealthfolio-wealthsimple-addon/security/advisories/new).

## Permissions

| Permission                                                                   | Why                                                           |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `accounts`: getAll, create                                                   | Find or create the accounts that mirror Wealthsimple accounts |
| `activities`: getAll, checkImport, import, saveMany, transfer pair functions | Skip known rows, import new ones, fix times, link transfers   |
| `portfolio`: getHoldings; `events`: onUpdateComplete                         | Compare holdings with Wealthsimple positions after an import  |
| `secrets`: get, set, delete, use                                             | Store tokens; let Wealthfolio attach the token to requests    |
| `network`: request                                                           | Call the two Wealthsimple hosts                               |
| `spending`: isEnabled, getSettings; `spending-settings`: updateSettings      | Add new Cash and credit card accounts to the spending tracker |
| `ui`: sidebar, router, onDisable                                             | Sidebar item and page                                         |

## Wealthfolio version notes

Two small features need host support that standard Wealthfolio 3.13 does not have yet:

- **Sidebar icon.** The add-on uses the Wealthsimple "W" logo. Standard Wealthfolio shows a generic icon instead until [wealthfolio/wealthfolio#2698](https://github.com/wealthfolio/wealthfolio/pull/2698) is released.
- **Spending tracker.** Adding new Cash and credit card accounts to the spending tracker automatically needs a host API that only the [`extended` fork](https://github.com/AleksandrZhukov/wealthfolio/blob/extended/FORK.md) has. On standard Wealthfolio, add them in **Settings → Spending** yourself.

Everything else works on standard Wealthfolio 3.13.

## Development

Needs Node 24 and pnpm.

```sh
pnpm install
pnpm type-check && pnpm lint && pnpm format:check && pnpm test
pnpm build && pnpm package   # dist/wealthfolio-wealthsimple-addon-<version>.zip
```

`pnpm dev:server` serves the add-on for Wealthfolio's add-on dev mode.

`VITE_WS_DIAG=1 pnpm build` adds a Diagnostics page that runs single API calls and builds anonymized fixtures. Production builds never contain it.

Test fixtures must be synthetic or anonymized, see [src/\_\_fixtures\_\_/README.md](src/__fixtures__/README.md). Never commit real credentials, tokens or account data.

The GraphQL queries are written from scratch. Do not copy code or queries from GPL-licensed Wealthsimple clients.

## License

MIT. Parts of the build setup are adapted from [wealthfolio-ibkr-addon](https://github.com/CoolONEOfficial/wealthfolio-ibkr-addon) (MIT), see [NOTICE](NOTICE).
