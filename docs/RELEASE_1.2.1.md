# Zoigram 1.2.1 for inZOI 0.12.1

## Phone compatibility

The 1.2.0 client could attempt registration before the phone's app container was ready. On inZOI 0.12.1 the baseline logged `PHONE_APPS_CONTAINER_MISSING` and the Zoigram icon was absent. Version 1.2.1 recognizes `ScrollBox_AppList` and retries registration while the phone UI initializes.

On 5 December 2026 Zoigram was opened from its icon on the in-game phone and the signed-in feed was inspected. The same run used a disposable local server to verify photo capture, the draft preview and publication of the test post. No photo was uploaded to the production server.

## Interface and photos

Photo Mode now retries the save-button lookup for a limited time if the button is unavailable when the widget opens.

Zoigram now uses the same native phone frame dimensions as Bubbly. Removing the previous 108% phone zoom leaves room for the game's status bar. The post composer, search and profile screens use the updated feed styling. The 700 ms animation plays on first open and is skipped when reduced motion is enabled.

The Instagram-inspired feed features a custom Zoigram wordmark. When the client cannot reach the server, the phone displays an offline message in the player's interface language.

Feed controls use localized accessibility labels and expose the active tab. Photos show a loading message while resolving and an unavailable message on failure. Feed errors no longer also show the empty-feed prompt.

## Client package

The [packaged client snapshot](../release-snapshots/1.2.1/) contains the player files under `InzoiSocial_YV6DPJ/`. The repository's historical 1.0.0 build instructions apply to the separate `InzoiSocial/` authoring tree.

The companion server on the VPS is **0.23.0-beta.5** (database schema 13). Its clean [source snapshot](../release-snapshots/server-0.23.0-beta.5/) matches the running API. The owner panel supports sortable tables and keeps the list position after closing a card; accounts can publish up to four stories per day. Server changes are versioned separately from this client package.

The SHA-256 of `Zoigram-1.2.1-inZOI-0.12.1.zip` is `C9A6FEF7729285CE68ED6A76EB04CB664DDB17B508859B370CB48AC721EC85B0`.
