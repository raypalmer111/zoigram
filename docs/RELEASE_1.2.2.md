# Zoigram 1.2.2 for inZOI 0.12.1

## What's new

You can now see when another player is using Zoigram. A green dot with a white outline marks the lower-right edge of an online player's avatar. Profiles, feed posts and people search results can also show **Online** or **Last seen**.

You choose whether to share your activity. Open **Settings → Privacy → Show my activity status** to turn it off. This hides both the online indicator and your last-seen time from other players. Activity status is enabled by default. Blocked players cannot see each other's status.

## Installation

Close inZOI, extract the player ZIP and replace your existing `InzoiSocial_YV6DPJ` mod folder with the included folder. Launch inZOI, open the in-game phone and select Zoigram. Community servers need Zoigram server **0.23.0-beta.6** for activity status.

## Player package

The [1.2.2 client snapshot](../release-snapshots/1.2.2/) contains the files from the player ZIP. The SHA-256 of `Zoigram-1.2.2-inZOI-0.12.1.zip` is `749A7061284C97EB26AB645E5BA190842BD71FE7B4D3A532B10B3C9328145DDF`.

## Community server

The [0.23.0-beta.6 server snapshot](../release-snapshots/server-0.23.0-beta.6/) implements activity status for signed-in accounts. An account drops out of the online list after two minutes without a heartbeat. Public last-seen times are rounded to the minute.
