# Zoigram 1.2.3 for inZOI 0.12.1

## What changed

- Fixed a case where Zoigram could keep receiving wheel input over the phone area after it lost contact with the in-game phone. Closing Zoigram or switching away releases that area. If the game stops updating the open app, its last input grant expires within six seconds.
- Returning to an open Zoigram page restores its scroll position and unsent form text. Releasing the middle mouse button while holding the left button no longer activates a button.
- Fixed duplicate requests, such as posting the same comment twice, when a request succeeded but Zoigram had to retry saving the reply locally. A failure to write a startup diagnostic no longer prevents the app from connecting.

## Installation

Close inZOI, extract the ZIP, and copy the included `InzoiSocial_YV6DPJ` folder into your inZOI `Mods/InGame` directory. When updating, merge with the existing folder and overwrite the shipped files. Keep your local settings, session and drafts.

The [client snapshot](../release-snapshots/1.2.3/) contains the files from the player ZIP. The SHA-256 of `Zoigram_1.2.3_INZOI_0.12.1.zip` is `6178FE02C0D28B32A150048EDB87A67F460C773418FB3F5EF8708D98DE9B3EBD`.

## Community server 0.23.0-beta.7

The server owner can delete an account from the Players panel by entering the player's current public ID and a reason. This removes the profile and its posts, photos, avatar and stories from the live community. Existing backups may retain earlier copies. The owner account is protected, and the inactive account list still requires an individual decision for each deletion. See the [owner panel guide](../release-snapshots/server-0.23.0-beta.7/ADMIN.md).

Checking activity status now looks up sessions for the requested profiles. The avatar upload page also clears the old preview when the selected file changes.

The community server has a 6 GiB media limit. Before accepting more media, it checks that the disks can still hold three backups, temporary space for rotating and verifying them, and 1 GiB of system reserve. If space is tight, players can still browse photos, delete content and make edits that reduce media usage. See the [storage settings](../release-snapshots/server-0.23.0-beta.7/deploy/README.md).
