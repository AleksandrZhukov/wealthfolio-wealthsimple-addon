# Fixtures

Synthetic or anonymized Wealthsimple responses only. Produce them with the
Diagnostics page (step G) or `node scripts/anonymize-fixture.mjs accounts.json activities.json`.

Synthetic id pattern: `<kind>-test0001`, matching `/^[a-z-]+-test\d{4}$/`, where
`<kind>` comes from the field (`account`, `activity`, `identity`, `group`,
`security`, `external`, `cursor`) and the number counts up per kind. The same
real id always maps to the same synthetic id, so links between rows
(`accountId`, `opposingAccountId`, `groupId`) survive.

Other replacements: emails become `user@example.com`, JWTs become
`redacted-token`, nicknames become `Account N`, merchant and counterparty names
become `Counterparty N`. Amounts, currencies, types, dates and ticker symbols are
kept as-is. Review the output by eye before committing.
