# Community 1.1 local test API

Server `0.23.0-beta.6`, SQLite schema 14. Normal Bearer authentication, visibility rules and existing error envelopes apply. All timestamps are Unix milliseconds. Collections and content IDs are positive integers; profile and activation IDs are UUIDs.

## Presence and session lifetime

`GET /api/info` advertises `features.presence: true`. An authenticated client sends `POST /api/presence/heartbeat` with `{}` while Zoigram is open, normally every 60 seconds. A heartbeat marks that session online for 120 seconds and returns `{ok,serverTime,onlineForSeconds,expiresAt}`. `DELETE /api/presence` closes only the calling session's online marker; another device remains online. New game sessions last 30 days, and heartbeat renews an active session when less than 29 days remain. Expired or revoked sessions cannot be restored by heartbeat.

Authenticated `GET /api/presence?ids=UUID,UUID` accepts at most 50 profile UUIDs and returns `{items:[{id,online,lastSeenAt,visible}]}`. Public `lastSeenAt` is rounded down to a minute. Blocked, banned, hidden and unknown profiles all return `visible:false`, `online:false`, `lastSeenAt:null`. The owner of a profile reads or changes visibility with `GET /api/me/presence` and `PUT /api/me/presence` (`{visible:boolean}`). Visibility defaults to on; turning it off hides both online state and last seen from other players while internal activity recording continues. No IP address is stored for presence. Schema 14 adds `profiles.presence_visible` and `profiles.last_seen_at` without changing existing posts or credentials.

`GET /api/info` advertises `locations`, `stories`, `postSearch`, `collections`, `creatorPowerDaily`, `postMoodBonus`, `photoReplacement`. A client must gate new routes by these flags when connecting to an older server.

## Replace a photo in an existing post

Desktop photo replacement is restricted to the one configured Zoigram owner UUID, and only that account's own posts. Ordinary players and separately granted Creators cannot use it, including on their own posts. `/api/me.profile.canReplacePhotos` is a server-derived boolean: true only when the authenticated viewer is the configured owner and the returned profile is their own. Other returned profiles have false. If no owner is configured, everyone is denied. Clients must require both `info.features.photoReplacement` (protocol support) and `me.canReplacePhotos` (account permission), as well as post ownership. Names, Creator/verification status and submitted permission flags never confer access.

Every post DTO has `mediaVersion`, an integer initially 0. It increases by one for each committed photo replacement, including non-cover album images. The revision is shared by all photos in that post. `GET /api/posts/:id` still returns `{post}`.

1. The authenticated configured Zoigram owner sends `POST /api/posts/:id/photo-edit` with exactly `{photoIndex, expectedVersion}`. The index is zero based (0–4) and must exist; `expectedVersion` is the post's latest `mediaVersion`. HTTP 201 returns `{uploadUrl,expiresAt,serverTime,postId,photoIndex,mediaVersion}`. The URL is `origin/photo-edit?lang=xx#TOKEN`; the token is 43 base64url characters. It expires in 10 minutes or at the issuing session's expiry, whichever is earlier. Both ticket creation and capability metadata include fresh `serverTime` in Unix milliseconds. Clients derive the remaining lifetime from `expiresAt - serverTime` (positive, at most 600000 ms) instead of trusting the desktop wall clock.
2. The desktop page takes the token from the fragment, removes it from the address bar, and uses `Authorization: PhotoEdit TOKEN`. The token cannot access account API routes. `GET /api/photo-edit` returns `{post,photoIndex,expiresAt,serverTime,completed,limits:{imageBytes:8388608,sourceBytes:67108864}}`. A pending token becomes stale if another replacement commits first. A completed token can retrieve the current post, including later replacements, until its original expiry.
3. The page prepares a selected PNG/JPEG/WebP locally (source up to 64 MiB) and sends `PUT /api/photo-edit` with exactly `{imageBase64}`. The prepared input must be at most 8 MiB. The server uses the existing shared upload admission/conversion gate, strips metadata, converts to JPEG, and updates the selected image/thumbnail/dimensions and aggregate stored bytes atomically. HTTP 200 returns `{ok:true,post,mediaVersion}`.

The same token with the same canonical input bytes is idempotent; a replay returns `{ok:true,post,mediaVersion,repeated:true}` without another conversion or edit. This also applies to simultaneous retries. A replay after a later edit returns the current post and never rolls that edit back. A used token with different image bytes returns 409 `photo_edit_reused`. Conflicting expected versions return 409 `photo_edit_conflict`; refresh the post and request a new link. Expiry, logout, session revocation, account ban or source-post deletion invalidate the capability (403 `photo_edit_expired`), including while its body is arriving or its photo is being converted. Owner permission is rechecked for capability GET/PUT and after body receipt, queueing and conversion. Starting the app with a different owner UUID immediately invalidates existing capabilities issued to the previous owner, including completed links (403 `photo_edit_forbidden`). The configured option is captured by value; mutating a caller options object cannot transfer permission. Tokens are stored only as hashes and bound to the issuing session, owner, post, index and expected revision.

Replacement preserves post ID, original creation time, caption, location, upload request identity, likes, comments, saved/collection references and pins. It does not create a post, notification or mood grant. Quota uses the selected old photo's exact storage delta plus all existing post/story/avatar/staged media. A failed conversion, quota check, conflict or revoked capability leaves the original media intact.

Signed post media includes its revision. After replacement, old URLs for every photo in the post return 403 `media_expired`; clients should use `/api/media/refresh` or refetch the post. Legacy signed URLs without a revision work only while `mediaVersion` is 0. Static assets are `/photo-edit`, `/photo-edit/app.js`, `/photo-edit/app.css` and `/photo-edit/photos.js`, with same-origin CSP and `Referrer-Policy: no-referrer`.

## Places and search

- `POST /api/posts` and the resumable `POST /api/uploads` start accept optional `location: {mapId, siteId, name}`. Omit or use null for no location. A location is part of retry identity, so it cannot be changed on a retry. Existing uploads without a location keep their old digest behavior.
- Every post DTO includes `location` (object or null). Keys use `(mapId, siteId)`; a translated display name does not create a different location.
- `GET /api/locations?mapId=...` returns `{locations: [{mapId,siteId,name,postCount}]}` from up to 100 recently used visible places. This is a community index, not an authoritative game place catalog. Native game labels remain client supplied.
- `GET /api/locations/posts?mapId=...&siteId=...&before=...` returns `{posts,nextCursor}`.
- `GET /api/posts/search?q=...&before=...` returns `{posts,nextCursor}`. Ordinary queries search normalized Unicode captions. A query beginning with `#` matches a complete normalized hashtag. Pages contain up to 10 posts. Hidden authors are excluded before cursor selection.

## Private collections

- `GET /api/collections` → `{collections}`.
- `POST /api/collections {name}` → `{collection}`; creating the same normalized name returns the same collection.
- `PATCH /api/collections/:id {name}`, `DELETE /api/collections/:id`.
- `GET /api/collections/:id/posts?before=...` → `{collection,posts,nextCursor}`.
- `PUT /api/collections/:id/posts/:postId`, `DELETE` at the same route → `{ok,collection}`.

A collection is `{id,name,createdAt,postCount}`. Names are 1–40 characters, maximum 30 collections per account. Access is owner only, including collection counts. Adding a post also saves it. Removing a collection or its membership preserves the ordinary saved post. Unsaving a post removes it from that owner's collections. Deleting the source post cascades all references. Images are never copied.

## Stories

- `GET /api/stories?profile=UUID&before=...` → `{stories,nextCursor,serverTime}` (up to 20).
- `POST /api/stories {requestId,caption?,imageBase64}` → `{story}`. One photo, up to 8 MiB before base64, caption up to 500 characters, up to 4 stories in rolling 24 hours. Canonical PNG/JPEG/WebP inputs are decoded and converted using the shared upload admission/conversion gate and storage budget. Metadata is stripped.
- `GET /api/stories/:id` → `{story}`, including fresh signed media URLs.
- `DELETE /api/stories/:id` removes one's own story and releases image bytes.
- `POST /api/reports {kind:"story",targetId,reason}` reports a visible story. Existing owner reports support preview, removal, resolution and audit.

Story DTO: `{id,author,caption,createdAt,expiresAt,imageUrl,thumbnailUrl,width,height,mediaExpiresAt}`. Lifetime is exactly 24 real hours from commit. Media is `/api/story-media/:id?grant=...` (optional `size=thumb`). HMAC namespace differs from post and avatar grants. Every fetch checks expiry, viewer session, both-direction blocks, author ban and deletion. An expired or deleted request ID cannot resurrect a story. Expired media is periodically scrubbed; minimal metadata and retry identity remain. A report retains its reason and author/target metadata after image expiry.

## Daily Creator ability

`GET /api/me/creator-power` is read only; it no longer hands out the old unlimited 60-game-minute grant. It returns:

```json
{"ability":"filming_learning","profileId":"UUID","multiplier":1.1,"durationRealSeconds":3600,"serverTime":0,"requestId":null,"activationId":null,"activeUntil":null,"nextAvailableAt":null,"active":false,"ready":true}
```

`POST /api/me/creator-power {requestId}` atomically consumes one activation. It returns the same fields with fixed `activationId`, `activeUntil = activation time + 1 hour`, `nextAvailableAt = activation time + 24 hours`. Different concurrent requests can consume only one activation. A retry of the same request always returns that activation's original deadlines, even after expiry. GET keeps the latest activation and deadlines after expiry, allowing a client to distinguish a completed daily cycle from a lost response. Current Creator permission is checked for both routes and retries. A cooldown returns HTTP 409, `code: "creator_cooldown"`, `retryAfter` and `Retry-After`; this expected rejection is excluded from operational errors.

Status includes the original `requestId` for this authenticated account's latest activation. A client that persisted the pending request and original selected Zoi before POST can correlate a lost response with GET and recover the same grant. GET does not start or extend an activation. Another user's activation or request ID is never exposed.

The server controls grant eligibility and timing. A local client still controls native game effects; server authorization cannot prevent a modified offline client from changing a single-player game.

## Posting mood bonus

`POST /api/posts/:id/mood-bonus {requestId}` only accepts a committed own post, first claimed within 10 minutes of posting. It returns `{ability:"shared_moment",profileId,postId,activationId,issuedAt,grantExpiresAt,serverTime,durationGameMinutes:120,moodDelta:1}`. `issuedAt` is immutable; `grantExpiresAt = issuedAt + 2 minutes`. A replay of the same post returns the same activation and deadlines, including when sent with another request ID. A request ID cannot be used for two different posts.

The client must reject expired grants, keep its bounded persistent replay ledger, apply to the originally selected Zoi only, and prevent stacking/refresh while the mood is active. `serverTime` is fresh response time, not the issuance time. Game-time duration is deliberately distinct from the Creator real-time duration. A request does not imply that the native effect succeeded.

## Storage and compatibility

Schema 12 adds post locations, hashtag indexes, collections/memberships, stories, Creator activation records and mood claims, plus optional resumable-upload location JSON. Backups include counts for all new tables and restore the same database content. Story image bytes count toward the same quota and owner operation metrics as posts, avatars and staged uploads. Existing account, post, notification and public-ID tables and identities are preserved. Normal post/album creation and retry contracts without new metadata remain compatible.

Schema 13 adds `post_media` revisions and `photo_edit_tokens` capabilities without altering the existing `posts` table. Both cascade on post deletion; capabilities also cascade on session/account deletion. Backup manifests include both tables, and restore preserves revisions, token expiry/completion and replacement image bytes. Existing schema 12 backups remain verifiable and migrate on opening a restored database.
