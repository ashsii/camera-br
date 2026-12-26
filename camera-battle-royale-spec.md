# Camera Battle Royale: Game and Site Design

A phone-browser game for one group playing in a walkable part of a city. Teams
move between photo checkpoints. A player can also submit a photo of an
opponent and select their team. The moderator decides whether to approve the elimination. The last team standing wins.
There is no maximum round count.

**First playtest:** four teams of three to five friends, one non-playing moderator,
five minutes of immunity and five-minute rounds. Budget time for setup,
pauses and final review as well as play. These are tuning defaults, not
limits on group size. Aim for $0 hosting for occasional games (section 6).

## 1. Access and teams

- One shared HTTPS player URL, one game at a time. No room codes, accounts,
  player passwords or app installation. Share the URL privately.
- Enter a name to join. Trim spaces and compare names case-insensitively while
  keeping the display spelling. Reserve `mod` in every case. The same browser
  resumes automatically with a random session cookie. To reclaim an occupied
  name on a new phone, ask the moderator to transfer it and revoke the old
  session. A display name alone never restores access.
- The organiser opens a separate, private setup link on the same site. Exchange
  its high-entropy, single-use token for a moderator session. Put the token in
  the URL fragment, remove it from history on redemption and never log it.
  Bootstrap the first token via a deployment secret. Allow a signed-in moderator
  to pair another browser or revoke one; support recovery by rotating the
  bootstrap secret and revoking old sessions. Typing `mod` cannot grant access
  to private photos, reset or game controls.
- Each player joins one team. The moderator creates, renames, resizes, deletes,
  and confirms teams. Any player can rename their own team.
- In the lobby, the moderator sets each team's capacity, and players
  choose among teams with space. Deleting a team in the lobby returns its members
  to the unassigned list. Lock team membership once play starts.

## 2. Team photos and match start

1. Confirm at least two non-empty, roughly equal teams, a safe playing boundary,
   an accessible meeting point, the round length and the last round number.
   Brief everyone on photo consent, how to stop play and where to regroup.
   Search the area before starting so the moderator can check routes in peace.
2. The moderator goes through the teams and takes a group photo for each team
   icon. If a team already has a suitable photo, the moderator can reuse it
   instead of taking another.
3. Once the teams and icons are ready, the moderator starts the five-minute
   immunity countdown. No eliminations or checkpoint penalties apply during immunity.
4. During immunity, teams spread out within a small starting zone. The moderator
   queues the first draw if not already prepared. Start with three checkpoints for
   four teams, two for two or three teams. Keep the first draw hidden.
5. At the end of immunity, if a set is queued, announce the first checkpoints and open both
   check-in and elimination submissions.

## 3. Map, random draw, and rotation

The moderator picks **an area on the map**, not a pre-approved list of sites.
The app draws from real landmarks returned for that area, not random coordinates.

1. On the moderator's phone, pan and zoom to a compact, walkable area and tap
   **Search this area**. Use the visible map rectangle for the first version.
2. Fetch mapped points of interest in that area and show them as candidate pins.
   Prefer outdoor landmarks with an identifiable photo subject, such as a
   public sculpture, memorial, square, or park entrance. Filter out obviously
   unsuitable entries. Map data does not guarantee public access or a safe route.
3. Tap **Random draw** to sample distinct pins at random. Avoid recently used
   locations where possible and deduplicate entries for the same landmark.
   The moderator can replace a pin, redraw the set, or exclude a bad pin for
   the rest of the game.
4. Tap **Queue for next round**. There is one live set and one upcoming set.
   The moderator can change the number of checkpoints for the next draw without
   changing what's already live. Only the moderator sees the upcoming set.
5. After immunity and at each cutoff with play continuing, reveal
   the queued set and start a full round. Show each name, a short description
   of what to photograph, an optional map pin and a **Walk there in Google
   Maps** link. Never require tiles to load before showing links or taking photos.

Generate each link from the checkpoint's saved latitude and longitude using a
[Google Maps directions URL](https://developers.google.com/maps/documentation/urls/get-started#directions):
`https://www.google.com/maps/dir/?api=1&destination=LAT%2CLNG&travelmode=walking`.
It opens the Google Maps app if installed, or the browser otherwise. Leave the
origin blank so Google Maps handles the starting point; the game does not
request the player's location. These links need no Google API key or billing
setup. In-game maps and landmark search use Google Maps Platform.

### Keep every draw walkable

- From the starting zone, then from **each** live checkpoint, the moderator must be
  able to point to at least one next checkpoint reachable in about three minutes
  at the group's walking pace. Check real paths, lights and crossings, not
  straight-line distance. Leave two minutes for finding the subject and uploading.
  Use longer rounds for the whole game if the area calls for it.
- Prefer a new landmark over repeating a live one. As teams drop out, reduce
  the draw to encourage encounters, but keep two choices if possible so one
  team cannot simply wait at the only destination. Never trade safety for variety.
- If search fails, reuse the saved pool or let the moderator enter a verified
  landmark, coordinates and description manually. If routes still don't work,
  change the area. Warn the moderator with 90 seconds left if nothing is queued.
- If the next set is incomplete, score the completed round normally, then wait
  with the clock and submissions stopped. This also applies after immunity.
  Start a full round automatically as soon as the set is ready.
- **Safety stop** freezes play immediately. For a brief interruption resume
  with the time remaining. For an unsafe checkpoint or widespread upload failure,
  void the affected round's checkpoint requirement for everyone, replace
  the set and restart that round with a new ID and full time. Keep approved
  eliminations and review earlier valid claims. Broadcast the reason and use the agreed fallback
  group call if the site itself is unreachable.

## 4. Checkpoints, eliminations, and winning

| Action | Rule |
|---|---|
| **Checkpoint photo** | Choose any one live checkpoint. One active teammate uploads a fresh photo showing the landmark and following the round's photo prompt, if set by the moderator. One accepted check-in covers the team. Stay together on the honour system; no group selfie or GPS required. |
| **Missed checkpoint** | The first missed round is the team's one free miss for the game. A second miss knocks the team out. No misses accrue during immunity or pauses. Score resumed rounds only when completed. |
| **Elimination photo** | During live play take a fresh, clear photo of one identifiable active opponent and select their team. No old photos, screenshots, reflections or bystanders as targets. Players may submit more elimination photos while earlier ones await review. Submit in the round when the photo was taken. The claim starts as **Pending** and the opposing team remains active. |
| **Moderator decision** | The moderator reviews the photo in a private inbox and approves or rejects the claim. Approval eliminates the entire opposing team and automatically denies its pending elimination requests and check-ins. Rejection changes no one's status. |
| **Winner** | A team is out when all its players are eliminated or it misses a second checkpoint. The last team still in wins after outstanding claims are settled. See the timed finish below. |
| **Reset** | The moderator can reset the game from the same URL. Proposed default: confirm the reset, keep the outgoing game's event history if it started, clear the live round history, queue, claims, misses, and eliminations, and offer **Keep teams and icons for a rematch**. Otherwise return to an empty lobby. |

When the moderator approves an elimination, show everyone else an in-game
announcement naming the eliminated player, with a **View photo** option.
The eliminated player's first notice instead reads **You've been eliminated**,
names the player who eliminated them, and displays the approved photo immediately.

### How to resolve close calls

- A check-in counts only once the moderator approves a photo received
  **before** the deadline. Confirm receipt to every teammate and return that
  receipt on retries. If denied before cutoff, the team can submit a
  replacement. At cutoff, finish reviewing pending check-ins before scoring
  misses. Only approved check-ins appear in the Event Feed. Approval does
  not provide immunity from eliminations.
- Review elimination requests in server receipt order. A team stays active until its elimination
  is confirmed. The game automatically denies that team's pending elimination requests and
  check-ins. Mark requests against an already eliminated team as duplicates. Reject unclear evidence. Aim for review within
  30 seconds and pause if the inbox backs up.
- At a cutoff, lock submissions. If claims or disputes remain, show **Review**
  and freeze play. Pause for a dispute before the cutoff if a replacement
  may be needed. Resolve timely elimination requests first, then apply checkpoint misses
  to all surviving teams together. Mid-round, if only one team remains,
  close submissions and settle outstanding claims without charging a miss for
  the partial round. Never start another round while the winner is uncertain.
- **Finish:** continue as long as at least two teams survive. If nobody
  survives the deciding batch, call a draw. Show the reason and lock the
  result before archiving. The moderator can reset from the paused controls
  to end a game early.

## 5. Phone screens

| Screen | Shows |
|---|---|
| **Join and lobby** | Name entry, team selection, roster, team rename, and team icons when available. |
| **Play** | Immunity or round countdown, round number and limit, photo prompt, checkpoints and walking links, optional map, **Check in** and **Eliminate**, team receipt, misses, connection and player status. Eliminated players can watch but not submit or scout. |
| **Moderate** | Team management, group photo walkthrough, start controls, map search, checkpoint count, draw and queue controls, upcoming preview, photo claim inbox, **Event History**, and reset. Keep **Safety stop**, **Resume** and **Replace unsafe set** prominent. |
| **Result** | Winner(s) and icons or draw, scoring explanation, meeting point and rematch option. |

### Event History

- Keep events for the current match and the three most recent completed or
  reset games. The moderator can open the original photo from events that
  have one. Resetting an unused lobby does not create a history entry.

### Multiple moderator devices

Show changes made from another moderator device. Reject stale actions that
would conflict with a newer game revision, and refresh before retrying.

## 6. Hosting and technical design

**Start with one Cloudflare Worker, one SQLite-backed Durable Object and
Google Maps Platform.** For a small, occasional match, the photos fit alongside the
game data. This avoids an always-on server, a separate database service,
a storage billing subscription and an idle-project wake-up before game day.
The trade-off is Cloudflare-specific code and a deliberate limit on photo size.

### What runs where

| Component | Responsibility |
|---|---|
| Private GitHub repository | Source, schema migrations, deployment configuration and tests. No photos, access tokens or secrets. |
| [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) | Deploy the mobile site and same-origin API together on the included HTTPS workers.dev hostname. Serve static files directly, route /api/* to the Worker. Keep preview data and secrets separate from production. |
| [Durable Object](https://developers.cloudflare.com/durable-objects/) | One stable object for this private group, not one per phone. Own sessions, roster, moderator log, round clock, queues, submissions, decisions, results and archive references across resets. Use SQLite transactions for decisions and separate tables for photo metadata and bytes. |
| [Google Maps JavaScript API](https://developers.google.com/maps/documentation/javascript) and [Places API (New)](https://developers.google.com/maps/documentation/javascript/nearby-search) | Moderator map and landmark search, plus the player checkpoint map. Use a website-restricted browser key. Search results are previews; only selected checkpoints enter the round queue. |

### Server rules and reconnects

1. Use Secure, HttpOnly, SameSite cookies, check the request origin on writes,
   and verify session, role, team, match and action permissions server-side.
   Rate-limit joining, photo attempts and searches. Joining is always
   available, but new players can only choose teams in the lobby. Use
   separate public event IDs rather than exposing session credentials.
2. Store phase, match ID, round ID, deadline, pause remainder, state version
   and an ordered event log. Use an alarm for the next deadline and the same
   advance-if-due function on every request. In one transaction check the
   expected phase and deadline before scoring, snapshotting results or
   advancing. Duplicate or stale alarms do nothing. Start each new clock at
   actual reveal; never apply several unseen rounds of misses after an outage.
3. Require match and round IDs on submissions, a unique request ID for retries
   and an expected revision on moderator edits. Recheck eligibility after
   receiving the body. Record the complete upload's receipt at the game
   object, validate and commit before acknowledging. Reject a receipt at or
   after cutoff. Enforce one counted check-in per team and round and one
   decision per claim. Return prior receipts on retries, even after cutoff.
   Reset changes the match ID and archives a started game only once.
4. Poll a small, role-filtered state endpoint every five seconds while visible,
   less often in the lobby. Include server time, deadline and latest version.
   Count down locally, refresh immediately on return from Maps, reconnect,
   submission or cutoff, and back off on network errors. Don't write a row
   on every poll. Stop polling after results are acknowledged. Show **Sending**,
   **Received**, **Late** or **Retry**; never show offline work as accepted.
5. Replay missed notices by event ID. Never send upcoming pins, private
   evidence or the moderator log to player clients. Authorise each image
   request. Current players may see team icons
   and approved elimination photos, and may see check-in locations and photos only while
   the moderator enables check-ins in the event feed. Denied check-ins are
   hidden. Use private, no-store responses for evidence. No public photo URLs.

### Photos and exports

- Rotate and re-encode on the phone to strip metadata. Start at 1,280 pixels
  on the long side, target 250–350 kB JPEG, maximum 500 kB (500,000 bytes).
  Show a preview and retry at lower quality if needed. Make icons smaller.
  Validate size, JPEG structure and dimensions on the server. Reject unexpected
  formats and metadata rather than trusting the filename or MIME header.
- Store JPEG bytes as a BLOB, not base64. Read one photo by ID only when
  needed, never with the roster or poll. Reserve space for check-ins and show
  the moderator remaining capacity. Budget 100 MB per game including icons;
  warn at 80 MB and stop new elimination submissions before they consume the remaining check-in
  allowance. Pause rather than penalise teams if storage fails.
- Delete photos when they are no longer referenced by the current match or
  retained event history.

### Free-tier budget

Example: 20 players, one moderator, four teams, eight rounds, one hour online.
These are planning estimates for a dedicated account, not measured usage or
a guarantee. Check provider dashboards before each event.

| Resource | Example load | Published free allowance |
|---|---|---|
| [Worker](https://developers.cloudflare.com/workers/platform/pricing/) | 21 phones × 3,600 seconds ÷ 5 = 15,120 polls. Add joins, actions, photos, retries and exports. | 100,000 dynamic requests/day; 10 ms CPU per invocation. Static asset requests served directly are free. |
| [Durable Object](https://developers.cloudflare.com/durable-objects/platform/pricing/) | About 15,120 object calls for those polls, plus actions and alarms. An hour continuously active at 0.125 GB is 450 GB-s. | 100,000 requests, 13,000 GB-s, 5 million rows read and 100,000 rows written per day. Index lookups and measure usage. |
| [SQLite storage](https://developers.cloudflare.com/durable-objects/platform/limits/) | 4 icons + 32 check-ins + 64 elimination attempts = 100 images. At 350 kB each, about 35 MB/game or 140 MB across four games. Even four 100 MB budgets total 400 MB before database overhead. | 5 GB per free account; 8 MB maximum SQLite row. Leave room for indexes and other projects. |
| [Google Maps Platform](https://developers.google.com/maps/billing-and-pricing/pricing) | About 21 initial map loads for 20 players and one moderator, plus refreshes. Count Nearby Search and Place Details separately. | Check the current published allowance and configured quotas for each SKU. |

Reuse the map instance across rounds and update the markers. If the map fails,
retain checkpoint labels, directions, and check-in controls. Test the real phones
and network before deciding to buy more capacity.

### When to use a different stack

- **Already built with [Supabase](https://supabase.com/pricing)?** Keep Pages,
  Postgres and private Storage for a pilot. The same 140 MB estimate fits
  its 1 GB file allowance. Budget for 5 GB egress and 5 GB cached egress,
  and check or restore the project before play after a week of inactivity.
  Use database transactions and private storage policies. Don't rewrite a
  working backend just to save an estimated $0.
- **More or larger photos?** Move only the bytes to private
  [R2 Standard](https://developers.cloudflare.com/r2/pricing/), keeping
  permissions and references in SQLite. R2 includes 10 GB-month, 1 million
  Class A and 10 million Class B operations per month and free egress, but
  requires [subscription checkout](https://developers.cloudflare.com/r2/get-started/)
  and can bill overages. Clean up incomplete uploads and orphaned objects.
- **Need faster notices or several long games a day?** At 21 phones,
  one-second polling uses 75,600 requests/hour before actions. Prefer
  hibernating WebSockets with snapshot recovery if five-second updates
  prove too slow, rather than shortening the poll interval for everyone.

## 7. Safety, privacy and first playtest

- Walk only. Stop before using a phone. No chasing, physical contact,
  blocking access, private property or photos across dangerous crossings.
  Stay in the agreed zone. No live player map, GPS proof or background tracking.
  Anyone can ask for a safety stop; only the moderator can pause the game.
  Eliminated players regroup rather than scout.
- Explain before joining who sees approved photos and that the moderator
  can export even rejected claims. Obtain consent, avoid bystanders and give
  people a way to request deletion. Purge old games after the event if the
  group does not want an archive. Reuse icons only with team consent.
- Defer automatic judging, push notifications, multiple rooms and automated
  route checks. If routing is added, send landmark coordinates only.

### Rehearsal before the first match

1. Walk the slowest routes with phones on mobile data. Try iPhone Safari
   and Android Chrome, camera permission denial, switching to Maps, a locked
   screen, weak reception and unavailable tiles. Verify the list still works.
2. Simulate 21 visible clients and a burst of simultaneous uploads. Check
   CPU, request and row counts, image legibility and moderator review time.
   If elimination requests routinely wait more than 30 seconds, reduce claim volume or pair
   a second moderator. If ordinary walking causes misses, lengthen rounds.
3. Test a retry after a lost receipt, exact-cutoff uploads, duplicate alarms,
   two moderators approving the same elimination, reciprocal elimination requests, a missing queue,
   an unsafe round, a final tie and a stale upload after reset. No double
   penalties, stale evidence or winner chosen by review order.
4. Try opening private photos and moderator controls from a player session.
   Verify denial, then finish or reset four games and check that Event History keeps the latest three.
