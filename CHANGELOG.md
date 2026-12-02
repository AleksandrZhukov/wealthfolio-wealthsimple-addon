# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

[1.0.0]: https://github.com/AleksandrZhukov/wealthfolio-wealthsimple-addon/releases/tag/v1.0.0
