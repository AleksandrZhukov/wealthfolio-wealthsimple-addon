# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-16

### Added

- Passkey login, now the default. The add-on asks Wealthsimple for a passkey challenge, shows a snippet to run in the Chrome DevTools console on my.wealthsimple.com, and logs in with the passkey result you paste back. The password is not used. The access stays read-only: a login that returns more than `invest.read trade.read tax.read` is refused and nothing is stored.

### Fixed

- Password login: Wealthsimple's Trusted Devices check now refuses password logins from the add-on with a plain `invalid_grant`. The form now says so and points to passkey login. Spaces in the authenticator code are removed.

## [1.0.2] - 2026-12-16

### Fixed

- Login failed with a bare `invalid_grant` even with the right password ([#1](https://github.com/AleksandrZhukov/wealthfolio-wealthsimple-addon/issues/1)). Like the Wealthsimple web app, the add-on now first gets an anonymous client token (`client_credentials`, scope `read`) and sends it as the bearer of the password login. The token is kept in the host's secret store only during the login and deleted right after.
- When Wealthsimple asks to approve the login in its mobile app (`login_challenge_required`), the login form now says so and waits up to 2 minutes for the approval, then finishes the login.

## [1.0.1] - 2026-12-09

### Changed

- The 30-day remember-me token is now opt-in. The login form has a **Remember this device for 30 days** checkbox, off by default. Logging in without it also deletes a token saved earlier.
- Sync no longer removes an existing transfer link. If either activity of a pair is already linked to another one, the pair is left alone and listed under **Transfer link conflicts** in the sync results.

## [1.0.0] - 2026-12-02

First public release.

### Added

- Log in to Wealthsimple with email, password, authenticator code and the browser's device id. Several logins, each in its own account group.
- Create one Wealthfolio account per selected Wealthsimple account: investing, crypto, Cash, HISA and credit card.
- Import trades, dividends, withholding tax, interest, fees, deposits, withdrawals, card purchases and refunds, transfers, currency conversions, crypto transfers, stock splits and bonuses, with the Wealthsimple time of day.
- Skip activities already in Wealthfolio by their Wealthsimple id.
- Link both legs of transfers between synced accounts.
- Compare Wealthfolio holdings with Wealthsimple positions after each import.
- Background sync every 6 hours while Wealthfolio is open, with a configurable interval.
- On hosts that allow it, add new Cash and credit card accounts to the spending tracker.

### Changed

- Renamed to Wealthsimple Sync. The add-on id stays `wealthsimple-sync`, so existing installs keep their connections.
- Requires Wealthfolio 3.13 or newer.

[1.0.1]: https://github.com/AleksandrZhukov/wealthfolio-wealthsimple-addon/releases/tag/v1.0.1
[1.0.0]: https://github.com/AleksandrZhukov/wealthfolio-wealthsimple-addon/releases/tag/v1.0.0
