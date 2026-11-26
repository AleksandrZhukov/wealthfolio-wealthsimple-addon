# Wealthfolio Wealthsimple add-on

Syncs Wealthsimple accounts and activities into [Wealthfolio](https://github.com/wealthfolio/wealthfolio) through the Wealthsimple web API.

> **Unofficial.** This add-on is not affiliated with or endorsed by Wealthsimple. It uses the same private API as the Wealthsimple web app, which can change at any time and break the sync. Use it at your own risk.

## Requirements

- Wealthfolio 3.10 or newer. 3.13 or newer is recommended: the add-on then stores a stable source ID on every activity (see [Duplicates](#duplicates)).
- A Wealthsimple login with an authenticator app (TOTP) for 2FA.

## Install

1. Build the ZIP (see [Development](#development)) or take it from a GitHub release.
2. In Wealthfolio open **Settings → Add-ons** and install the ZIP.
3. Approve the two network hosts the add-on asks for: `api.production.wealthsimple.com` and `my.wealthsimple.com`.
4. Open **Wealthsimple** in the sidebar.

## Connect a login

1. Press **Add connection**.
2. Fill in:
   - **Name**: becomes the Wealthfolio account group and the account name prefix, for example `Personal`.
   - **Email** and **Password** of the Wealthsimple login.
   - **Device id**: the value of the `wssdi` cookie of my.wealthsimple.com. Log in on my.wealthsimple.com in a browser, open DevTools → Application → Cookies and copy it. With a random device id Wealthsimple asks to approve the login on another device, which the add-on cannot do.
3. Enter the authenticator code when asked. Wealthsimple then returns a "remember me" claim that lasts 30 days, so later logins skip the code.
4. Pick the accounts to sync and the first day to import, then press **Save and sync now**.

One connection is one Wealthsimple login. Add one connection per person to sync a family; each gets its own group.

## What it does

- **Accounts.** Every selected Wealthsimple account gets one Wealthfolio account, named `<connection name> - <nickname or type>` (for example `Personal - TFSA`), with the Wealthsimple account ID as the account number. An existing account with the same number or name is reused.

  | Wealthsimple account                                | Wealthfolio type |
  | --------------------------------------------------- | ---------------- |
  | Self-directed (TFSA, RRSP, FHSA, non-registered, …) | SECURITIES       |
  | Managed (except private credit and fixed income)    | SECURITIES       |
  | Crypto                                              | CRYPTOCURRENCY   |
  | Cash, HISA (Cash TFSA, …)                           | CASH             |
  | Credit card                                         | CREDIT_CARD      |

  Other account types are listed as "Not supported yet".

- **Activities.** Buys, sells, dividends (cash and in kind), withholding tax, interest, fees, deposits, withdrawals, card purchases and refunds, internal transfers, currency conversions, crypto transfers, stock splits and bonuses. Rows that are not completed yet are skipped and retried on the next sync. Rows the add-on cannot map show up in the sync results with a reason.
- **Transfers.** Both legs of a transfer between two synced accounts, including credit card payments, are linked as a Wealthfolio transfer pair.
- **Positions check.** After an import, the add-on compares Wealthfolio holdings with Wealthsimple positions and lists any differences.
- **Schedule.** While Wealthfolio is open, the add-on syncs all connections every 6 hours, and on start when the last sync is older than that. You can change the interval (1 hour minimum) on the add-on page, or press **Sync now** / **Sync all**. Each sync re-reads the last 14 days of every account; **Full re-sync** on the accounts page reads everything again from the first day.
- **Spending tracker.** On a Wealthfolio host that exposes the spending settings API to add-ons, new cash and credit card accounts join the spending tracker automatically. On other hosts, add them in Wealthfolio's spending settings yourself.

## Duplicates

On Wealthfolio 3.13 or newer every row is imported with its Wealthsimple activity ID as `sourceRecordId`, and the host skips rows it already has. On older hosts the add-on puts a short tag (`[WS …]`) in the activity comment and matches on it, so do not edit that tag.

If you delete an imported activity in Wealthfolio, the next sync imports it again when it is inside the sync window.

## Privacy and security

- The add-on talks only to `api.production.wealthsimple.com` and `my.wealthsimple.com`. Nothing is sent anywhere else.
- The OAuth scope is read-only: `invest.read trade.read tax.read`. The add-on cannot trade or move money.
- The password and the authenticator code stay in memory during login and are never stored.
- The refresh token, the remember-me claim and the device id live in Wealthfolio's secret store (the OS keyring on desktop, the encrypted secret store on the server). The access token is stored only while a sync runs and is deleted afterwards.
- Secrets do not replicate through Wealthfolio device sync, so a second device shows "Log in again".
- **Remove** on a connection deletes its secrets and settings. Wealthfolio accounts and activities stay.

Report security issues through a private [GitHub security advisory](https://github.com/AleksandrZhukov/wealthfolio-wealthsimple-addon/security/advisories/new).

## Permissions

| Permission                                                                   | Why                                                            |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `accounts`: getAll, create                                                   | Find or create the accounts that mirror Wealthsimple accounts  |
| `activities`: getAll, checkImport, import, saveMany, transfer pair functions | Skip known rows, import new ones, fix times, link transfers    |
| `portfolio`: getHoldings; `events`: onUpdateComplete                         | Compare holdings with Wealthsimple positions after an import   |
| `secrets`: get, set, delete, use                                             | Store tokens; let the host attach the bearer token to requests |
| `network`: request                                                           | Call the two Wealthsimple hosts                                |
| `spending`: isEnabled, getSettings; `spending-settings`: updateSettings      | Add new cash and card accounts to the spending tracker         |
| `ui`: sidebar, router, onDisable                                             | Sidebar item and page                                          |

## Known limitations

- Options are not supported.
- In-kind transfers from other institutions are skipped; add them by hand.
- Corporate actions other than splits are listed for manual review.
- Crypto staking rewards are not imported.
- A transfer to another person's Wealthsimple account or to another institution stays as a plain deposit or withdrawal.

## Development

Needs Node 24 and pnpm.

```sh
pnpm install
pnpm type-check && pnpm lint && pnpm format:check && pnpm test
pnpm build && pnpm package   # dist/wealthfolio-wealthsimple-addon-<version>.zip
```

`VITE_WS_DIAG=1 pnpm build` adds a Diagnostics page that runs single API calls and builds anonymized fixtures. Production builds never contain it.

Test fixtures must be synthetic or anonymized, see [src/\_\_fixtures\_\_/README.md](src/__fixtures__/README.md). Never commit real credentials, tokens or account data.

The GraphQL queries are written from scratch. Do not copy code or queries from GPL-licensed Wealthsimple clients.

## License

MIT. Parts of the build setup are adapted from [wealthfolio-ibkr-addon](https://github.com/CoolONEOfficial/wealthfolio-ibkr-addon) (MIT), see [NOTICE](NOTICE).
