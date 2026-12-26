# Camera BR

A phone-browser game for one private group. Teams walk to landmarks and submit
checkpoint photos. A moderator reviews photos submitted for eliminations. No player accounts or GPS.

## Run locally

On Windows x64 double-click [start.cmd](./start.cmd), or run **Camera BR: local
game** from the VS Code task list. The first launch downloads the official
Node.js 24.24.0 executable to `.local/` and verifies its SHA-256. No installer,
package manager, PATH change, startup service or firewall rule. If using an
existing Node 24 runtime instead, run `node server.mjs` from this directory.

1. **Moderator:** open [localhost:8787](http://localhost:8787/) and enter
   `mod` as your player name. Anyone who can reach the game can do this.
2. **Players:** on the PC, open **Game → Invite players** and scan the QR code. The server
   also prints the current LAN address, e.g. `http://192.168.1.44:8787/`.
   Use the PC's address, not localhost, on phones. Use the same router, not
   guest Wi-Fi or cellular. The host can be on Ethernet. Keep the PC awake.
3. **Try two teams:** use one phone and the LAN address in a desktop browser
   as separate players, leaving localhost for the moderator. Another private
   browser window or a second phone also works. Use **Add team** to create two
   teams, then join different teams. Enter an existing player name on any
   device to use that player slot, even during a match. New players can sign
   in anytime; anyone joining during play spectates until the game returns to
   the lobby.
4. **Fast test:** set **Immunity (seconds)** to 10 next to **Start game**, and
   set **Minutes per upcoming round** to 1 in **Checkpoints**. Tap a landmark or select
   a search result, then choose **Add to queue**. Check walking routes in person
   before using the checkpoints in a real game.
5. Select **Start game** from **Queue** or **Game**. Confirm an existing
   group photo or take a new one for each team. Immunity starts after the
   last photo is confirmed. Empty teams are ignored and unassigned players
   spectate. After immunity, try a check-in and submit
   an elimination photo against the other team. Approve or reject under **Queue**.
   Set **Checkpoints per upcoming round** in **Checkpoints**. The queue is split top to
   bottom using each round’s checkpoint count. Edit an upcoming round’s minutes
   or checkpoint count and select **Save**. Blank fields follow the upcoming
   defaults. Select **Reset** to restore both defaults. Used checkpoints disappear at the end
   of the round. If the next group is incomplete, the clock waits and the round
   starts automatically as soon as the moderator queues enough checkpoints.
   The moderator’s **Pause** button pauses
   play. In a paused live round, queue safe checkpoints and resolve pending eliminations
   before **Restart round**. **History** lists events from the current game and recent games.
   **Game** contains reset controls.

### Phone and network notes

- Local HTTP is unencrypted. Use a trusted private network with consenting
  testers only. Do not expose the port to the internet. This is for LAN tests,
  not walking beyond Wi-Fi coverage. For a real city game use HTTPS hosting.
- The browser file picker supports phone camera capture and an existing image
  fallback. No live camera stream or location permission is needed. Select
  a JPEG if the phone browser cannot decode HEIC. A successful server receipt,
  not opening the camera, counts before cutoff. Retry the same upload after
  a network error; don't close the preview.
- If a phone can't connect, check the address printed by the current server,
  Wi-Fi client isolation, VPNs, and private-network firewall access for
  `.local/node.exe`. No automatic firewall changes. The PC address can change
  when the network changes. If multiple adapters appear, use the address
  belonging to the phone's router. Override the default port via `.env`.
- The default city map opens in Melbourne CBD. Choosing Google places needs
  an internet connection and a configured Maps key. Built-in maps work without
  a key. All players still need a connection to the game server.

### Play on a custom map

In the lobby, the moderator opens **Checkpoints → Custom map → Emporium Melbourne**.
Players get the same map automatically. To change maps, remove queued checkpoints
first. **Use city map** switches back to Google Maps. Resetting a game keeps the
chosen map.

- Select a floor, drag to pan, pinch or scroll to zoom, and press **Fit** for
  the whole floor. **Expand** opens a larger map. The keyboard controls are the
  arrow keys, +, − and Home. Search covers every floor.
- Tap a location to see its name, level and **Map Directions**. Moderators
  can add it to the queue. **In view** draws up to three locations whose
  centres are visible on this floor. **Whole mall** samples across all floors.
  Both skip live and queued locations. Review the results and queue the ones
  you want. Tap a result name to see it on the map.
- Lime marks live checkpoints and blue marks queued locations for moderators.
  Players get a list sorted by floor. **This floor only** filters it to the
  selected floor. **Show on map** jumps directly to a live checkpoint.
- The built-in map is schematic. Store positions, corridors and access points
  are approximate. Check the current signs before choosing a route.
  Google Maps opens a walking destination for the business and shopping centre.
  Indoor routing and a particular floor are not guaranteed.

The [Emporium data](./public/emporium.js) covers 169 listings in the
[centre directory](https://www.emporiummelbourne.com.au/opening-hours), including
services and dining. [UNIQLO](https://www.emporiummelbourne.com.au/stores/uniqlo)
has three floor-specific locations. The layout uses the
[centre map](https://www.emporiummelbourne.com.au/directions/centre-map),
[Vicinity floor overview](https://a.storyblok.com/f/129601/x/f0c9216941/emporium-melbourne-leasing-fact-sheet-31-dec-2025.pdf#page=2)
and an [older directory plan](https://www.australia-shoppings.com/uploads/mallplans/emporium-melbourne-plan1.jpg)
as references. It is a local snapshot. Confirm [Elka Collective](https://www.emporiummelbourne.com.au/stores/elka-collective)
before using it, as its Level 2 placement is provisional.

### Adding another custom map

Create a module under `public/`, then import its configuration and add it to
the `customMaps` array in [custom-maps.js](./public/custom-maps.js). The same
registry supplies the picker, game validation, directions, and both map views.
For example, a single-level venue can use this configuration.

```js
export const gardens = {
  id: 'gardens',
  name: 'Example Gardens',
  address: '1 Example Street, Melbourne VIC',
  frame: [0, 0, 800, 600],
  levels: [{
    code: '', title: 'Gardens',
    units: [
      ['oak', 'Old Oak', 80, 40, 140, 90],
      ['cafe', 'Garden Cafe', 450, 300, 170, 90, 'Garden|Cafe', 'dining'],
    ],
  }],
}
```

- Give the map and its locations stable URL-safe IDs. A checkpoint uses the
  map ID, floor code and location ID together. Preserve them when updating names.
- List floors in display order with short codes like `B1`, `G`, `M` or `1`.
  An empty code omits the level label on a single-level map. `defaultFloor`
  selects the initial code. Each floor can override the map's `frame`.
- The frame and unit rectangles use SVG coordinates in the order x, y, width,
  height, measured from the upper left. Each unit starts with its ID and name,
  then those four numbers. Optional fields follow for the map label (use
  `|` between lines), colour style (`shop`, `anchor` or `dining`) and a Google
  Maps destination string. The rectangle centre is the target for zoom and draws.
- Optional floor fields include an SVG path `outline`, local SVG `artwork`,
  `signs` as [x, y, text, rotation], and pairs of coordinates for `lifts` and
  `escalators`. `shapes` maps location IDs to SVG paths relative to each unit.
  `notes` adds details to search and selection results. At the map level,
  `locationType`, `drawAll` and `directory` customise the wording and link.
- Run `node --test` to check the registry, floor bounds and overlapping units.

### Set up Google Maps

1. For a local trial, get a [Google Maps Demo Key](https://developers.google.com/maps/billing-and-pricing/demo-key-setup).
   For production, use a billing-enabled Google Cloud project and enable
   **Maps JavaScript API** and **Places API (New)**.
2. Copy [.env.example](./.env.example) to `.env` if it doesn't exist. Set
   `GOOGLE_MAPS_API_KEY` and restart. This is a browser key: restrict it to
   the two APIs and the website origins that will actually open the game,
   such as `http://localhost:8787/*` and your hosted origin. For a LAN test,
   allow the LAN URL if supported by your key's website restrictions.
   Optionally set `GOOGLE_MAPS_MAP_ID` to your JavaScript map ID.
3. Open **Checkpoints** as moderator. Drag with one finger and pinch, scroll,
   or use +/− to zoom. **Expand map** keeps the picker open while you queue
   multiple stops. Tap a Google place label or result pin to preview and add it.
   **Browse here** finds up to 20 nearby places in view; pan or zoom and browse
   again to explore another part of the map. You can also search the visible map
   area by name, address, or category (like cafés or parks). Press Enter to
   show results without queuing anything. **Random draw** previews up to three results;
   select the ones you want and click **Add to queue**. Google landmarks use
   their Google Maps names. Unlabeled points cannot become checkpoints.
   Players get an embedded map with normal/satellite views in each live round.

Use the [official price list](https://developers.google.com/maps/billing-and-pricing/pricing)
to estimate usage. Map loads, Nearby Search, and Place Details count separately.
Review quotas and billing alerts on the Google Cloud project before sharing
a production key. Before public deployment, review the
[Google Places policies](https://developers.google.com/maps/documentation/places/web-service/policies)
for terms, privacy, and attribution requirements.

For indoor play, select **Choose mall** on the moderator checkpoint map
before queuing checkpoints. Map taps, browsing, searches and random draws
only offer places Google lists inside that mall. Text searches and draws cover
the whole mall; **Browse here** uses the current view. When Google supplies
floor information in addresses, results are sorted by level. Tap a level to filter
the blue pins and result cards, **?** for unknown floors, or **All** to reset.
On both city and mall maps, **Checkpoints** shows the level beside each
checkpoint name when Google lists one. This works with **All** selected.
The filters do not change Google’s underlying map labels or display indoor floor plans.

### Stop, reset or remove

Stop the terminal with **Ctrl+C** (confirm if prompted) or terminate the running
task in VS Code. State and images persist in `.local/game.sqlite`. The clock
uses absolute deadlines; pause first to preserve remaining time. **Reset**
keeps event history for the last three started matches. A fresh reset clears
teams; add teams again before playing. To erase local history, stop the server
and delete the database and any SQLite sidecars. Deleting the entire folder
after stopping removes the local runtime, server and data. Browser cookies and site data remain on their devices.

## Development

Dialogs share one dismissal handler: click or tap outside to close, or use
Escape. Keep new dialogs on this same path so they behave consistently.

No frontend build step. Run `.\.local\node.exe --test` after first launch or
`node --test` with Node 24. Tests use in-memory SQLite, never the lobby database.
For a disposable test server set `CBR_TEST=1` and a different `PORT` in the
test shell. Don't run two processes against the same database.

- [Shared rules](./lib/game.mjs) and [HTTP API](./lib/api.mjs) power both
  [local Node](./server.mjs) and [Worker](./worker.mjs) entry points. One
  game snapshot and a separate table of compressed JPEGs commit together.
  Local games use server-sent events and hosted games use hibernating WebSockets
  to notify visible screens of changes. Browsers fetch their own game state on
  each update and fall back to polling if the connection drops.
- [Game design](./camera-battle-royale-spec.md) describes the target rules and
  hosting budget. This base build uses an honour system, not image recognition.
  No automatic route safety checks, push notifications or offline uploads.
- [public/vendor](./public/vendor) contains qrcode-generator 1.4.4 with its licence. No CDN is required for scripts.
- Before pushing, check `git status --short --untracked-files=all`. The runtime,
  SQLite files, local environment, Wrangler state, JPEGs and exports are ignored.
  Never commit private invitation links or credentials.

## Later: Cloudflare deployment

[wrangler.jsonc](./wrangler.jsonc) declares static assets and one SQLite-backed
Durable Object. Git upload alone does not deploy a backend; GitHub Pages
cannot run this API. No remote deployment or account setup is required locally.

For a Worker deployment, set **GOOGLE_MAPS_API_KEY** as a Worker secret
and optionally set **GOOGLE_MAPS_MAP_ID** as a Worker variable.
On Windows, run `deploy.cmd` to deploy with the project's portable Node.js
distribution without changing your PATH. Use `deploy.cmd --dry-run` to check
the build without publishing. Sign in to Wrangler before the first deployment.
The shared Game PIN starts at `1111`. The moderator can change it under
**Game → Game controls → Change Game PIN**. The PIN is required for
name-based sign-in, including moderator sign-in. It does not distinguish
player roles: anyone with the PIN can still sign in as any player or as
moderator. Use access protection for the hosted site and share the PIN only
with your group.

To enable **Game → Game controls → Cloudflare usage**, put these values in
the hosted Worker's **Variables and Secrets** (not in the game PIN):

- `CF_ANALYTICS_ACCOUNT_ID`: the account ID from Workers & Pages.
- `CF_ANALYTICS_TOKEN`: a read-only Cloudflare Analytics API token scoped
  to that account. Store it as a secret.
- `CF_USAGE_OWNER_KEY`: a separate six-digit owner PIN. Enter it in the
  usage dialog; do not share it with players or reuse the Game PIN.

The panel shows account-wide Workers requests for the UTC day and Cloudflare's
latest reported Durable Objects storage hour. It caches queries for five
minutes and is not an exact billing counter.
Cloud data starts empty and is independent of local tests. Verify the hosted
alarms, cookies, route permissions, storage and quotas before a real event.

To wipe **only the hosted game**, first deploy the current Worker and set
`GAME_WIPE_SECRET` in Cloudflare Workers **Variables and Secrets**. Use a
random secret of at least 32 characters, separate from the Game PIN. Run
`wipe-cloud-game.cmd`, verify the printed hostname, then type `WIPE` and
enter the secret. Pass the hosted HTTPS URL as the first argument if the
hostname has changed. The wipe removes all hosted game data and restores
default settings, including PIN `1111`. It leaves the local database alone.
