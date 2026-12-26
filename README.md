# Dronez: Swarm Operator Console

A 3D operator console for AI drone swarms, built around spatial awareness and management by exception.
It has a multi-tenant command-centre server with live drone video and face matching, a drone agent, a swarm simulator, and the console.
How the backend works: [docs/backend-design.md](docs/backend-design.md).

## Quick start

Requires Node 20.19+, Java 21, Docker and `ffmpeg`. Node 22 removes some engine warnings.

```bash
npm install
npm run dev:sample   # backend + one drone sending a sample video + console on http://localhost:5180
```

The first run downloads the face models and four public-domain NASA photos, makes a short video from them, and puts one person on the watchlist using a *different* photo. Sign in with organisation `demo`, username `operator` (password in `apps/sim/.env.example`), and open **Hyderabad HITEC City**. A possible match appears within about 20 seconds for you to confirm or reject.

| Organisation | Username | Can do |
|---|---|---|
| `demo` | `admin` | Everything, including the **Watchlist** |
| `demo` | `operator` | Hyderabad centre: command, review matches |
| `demo` | `viewer` | Hyderabad centre: watch only |
| `demo` | `hosur` | Hosur centre: sees only the Hosur site |
| `acme` | `operator` | A separate organisation: sees nothing of `demo` |

These accounts exist only in development mode, which accepts connections from this machine only.

### Use your own video

```bash
AGENT_VIDEO=/dev/video0 npm run dev         # webcam
AGENT_VIDEO=rtsp://camera/stream npm run dev
AGENT_VIDEO=/full/path/flight.mp4 npm run dev
# People far away (small faces): send more detail and accept smaller faces
FACE_MIN_PIXELS=24 AGENT_MAX_WIDTH=1920 AGENT_VIDEO=/full/path/flight.mp4 npm run dev
```

Then sign in as `admin`, open **Watchlist**, and add a clear front-facing photo of someone who has agreed to the test. `npm run dev` without `AGENT_VIDEO` flies a drone with a drawn camera picture.

### Find a person in a video or live stream

Sign in as `admin`, open a site with face recognition and choose **Find person**.

1. Choose where to look: a video file on your computer, or a live stream (a drone's camera, this computer's camera, or a WebRTC/WHEP address).
2. Tick up to 10 people from the watchlist, or choose **Add a person** and give a photo.
3. Start. Every face gets a thin box and a wanted person gets a heavy red one with their reference. The right side shows their photo next to the clearest look at them, and when they were seen.

A live picture is shown a moment late (the delay is on the picture), so that the boxes are ready with it. A video file needs a format your browser can play (MP4 with H.264 is safest), and a face must be at least 32 px in a 1080p picture.

### Run it for real

Commands run from the repository root.

1. Build: `npm run build` (console) and `(cd backend && ./gradlew bootJar)`.
2. Get the face models: `npm run provision -- install-models backend/models`.
3. Set `DB_OWNER_PASSWORD`, `DB_APP_PASSWORD` (letters and digits) and `SERVER_ALLOWED_ORIGINS` (the console's address), then start two copies of everything:
   ```bash
   docker compose --profile app up -d --build --scale gateway=2 --scale ingest=2 --scale faces=2
   ```
   It listens on `127.0.0.1:8088`. Put TLS in front and set `SERVER_PROXY_HOPS=2`.
4. Describe your organisation in a JSON file (`TenantFile` in `backend/data-repo`) and apply it: `npm run provision -- apply tenant.json`. Make password hashes with `npm run -s provision -- hash-password`. These need `DATABASE_URL` and `DATABASE_ADMIN_URL`, see [backend/.env.example](backend/.env.example).
5. Issue a key for each drone: `npm run -s provision -- drone-key <organisation> <drone>`. Give it to the drone as `AGENT_DEVICE_KEY`, with `AGENT_SERVER_URL=wss://your-host/ingest`.

### The swarm simulator

`npm run dev:sim` runs the console against the simulated swarm instead: formations, several drones, simulated AI. The rest of this README describes the console and that simulator. The simulator ignores the organisation field.

## Sign-in, sites and missions

- **Operators** come from a JSON file of hashed passwords (scrypt). Development falls back to `apps/sim/operators.example.json`, and production refuses to start without `SIM_OPERATORS_FILE`. Create a hash with `read -s PW && printf %s "$PW" | npm run -s hash-password -w @dronez/sim`. Roles: `viewer` can watch only (the server rejects their commands); `operator` and `admin` can command.
- **Sessions** use random 256-bit bearer tokens with an expiry (`SIM_SESSION_TTL_MIN`). On the live WebSocket the token travels as a sub-protocol, never in the URL. Sign-in is rate-limited per address, and failed attempts take the same time whether or not the user exists.
- **Sites** are places of work, each running its own swarm. There are four built-in sites, one per mission type:

  | Mission | Formation and altitude | What the AI looks for |
  |---|---|---|
  | Perimeter patrol | Ring, 45 m | Intruders, fence breaches, open gates, unauthorised drones |
  | Warehouse security | Grid, 18 m | Intruders, open dock doors, forklifts in restricted zones, smoke, fallen pallets |
  | Solar farm inspection | Grid, 30 m | Panel hotspots, cracks, soiling, inverter overheating |
  | Search & rescue | Dispersion, 50 m | People (stationary or moving), wrecks, signal mirrors, phone signals |

  For your own sites, write a file like `apps/sim/sites.example.json` and point `SIM_SITES_FILE` at it. Each entry sets a location and mission, and can override fleet size, altitude, formation and anomaly types.

## Camera control view and video

The **Camera** layout shows one drone's camera large. It draws the AI's processed anomalies on the picture: boxes with this camera's confidence, the fused confidence, and swarm-verified vs single source. Beside it is a list of that drone's anomalies and recent events, with a strip below for switching drones. **Auto-follow** moves to whichever feed shows the most critical anomaly, at most once every 5 seconds, so the picture doesn't flicker. Without auto-follow, the camera stays on the drone you picked.

Video sources, per drone:
- **WebRTC (WHEP):** real-time, under a second of delay. RTSP or SRT drone cameras go through a media gateway such as MediaMTX.
- **MJPEG.**
- **MP4 / WebM.**
- **This device's camera:** for testing the overlay on real video.
- **Simulated drone camera (default):** when a drone publishes no stream, the swarm server renders its camera as MJPEG at 8 fps, in **EO** (visible) or **IR** (white-hot thermal). The picture shows the same world the AI model sees, so every box sits on the thing it labels. Labels are drawn by keyword, so any label looks plausible (person, vehicle, smoke, fire, crack, pallet, panel and so on). Streams open with a single-use ticket that expires after 30 seconds (`POST /api/video/ticket`); limits are 8 streams per server and 3 per operator, and opening a 4th camera retires your oldest.
- **Camera pointing (gimbal):** drones don't only look straight down. Each mission sets a default tilt: 35° (oblique) for parking lots, about 50–65° for perimeter, warehouse and search work, straight down for solar panels. In the Camera control view an operator can tilt the camera (10° = near the horizon, 90° = straight down) and pan it ±180°, for one drone or the whole swarm. Presets: Straight down, Inspect ahead, Look left, Look right, Horizon. The AI sees through the same camera, so tilting up finds things far ahead, panning finds things beside the drone, and every box stays on its object. View-only accounts can't move cameras. Command: `{"type":"set_gimbal","droneId":"UAV-03","gimbal":{"pitchDeg":35,"yawOffsetDeg":90}}`; leave out `droneId` to point every camera.
- **Scenes:** the simulated camera renders a 3D setting for each site: open terrain with roads and trees, a **parking lot** (about 6,500 marked bays with about 4,400 parked cars, fire lanes, light poles), a warehouse yard (buildings, containers, trucks) or a solar field (panel rows). Anomalies have real height (people, vehicles, smoke columns, fire), cast shadows and fade into the haze with distance. A sites file can set `scene` and `gimbalPitchDeg` per site.
- **Live trace:** a moving anomaly (person, vehicle, forklift...) leaves a dotted trail on the camera picture showing where it has been, and a matching line on the map. The trail is drawn on the ground, so it stays put as the drone moves or the camera turns. Contract: `observers[].trail` (image points in that drone's camera) and `track` (ground points), up to 32 each, oldest first.
- **Face recognition:** at sites with a watchlist, the AI tries to match each person's face against it. The result shows under the person's box (`FACE WL-0042 91%` or `FACE no match`), in the anomaly lists, and as a critical **Watchlist match** event; a match always makes the detection critical. As with a real camera, faces only resolve within about 45 m and from the side (from straight above you see the top of a head), so tilt the camera to inspect people. Contract: `face` = `{ status, subjectId, list, similarity, droneId, seenS }`. It carries a gallery id only, never a name or a face image: identities stay in your own system. In the simulator, about 30% of people are on the watchlist, with made-up ids. Default watchlists: perimeter "Trespass notice", warehouse "Banned visitors", parking "Vehicle crime watchlist", search & rescue "Missing persons"; solar sites have none. A sites file sets `"watchlist": "Name"` or `"watchlist": false` per site. Check the privacy and surveillance law where you fly before turning on face recognition for real.
- **Real footage:** recorded drone clips the server plays on a loop as a camera source (Video source → *Real footage*). The detections are still simulated, so on real footage the console hides the AI boxes and says so on the picture; the anomaly lists keep working. The licence credit is shown on the picture. Clips live in `apps/sim/media/` (or `SIM_MEDIA_DIR`), listed in `media.json` with id, title, file, credit, licence and source URL; only listed files are served, to signed-in operators, via an hour-long ticket tied to the session. Video files are kept out of git. To fetch the bundled example (CC BY 3.0, Flykit production, via Wikimedia Commons, about 20 MB):
  ```bash
  curl -fL -o apps/sim/media/rally-cars-480p.webm \
    "https://upload.wikimedia.org/wikipedia/commons/transcoded/a/ab/Aerial_drone_chase_of_rally_cars.webm/Aerial_drone_chase_of_rally_cars.webm.480p.vp9.webm"
  ```
- **Preview only:** a light view drawn in the browser, with no video traffic. It is also the fallback if a stream fails, marked **SIM**, with a **Retry** button.

The gateway can publish a stream for every drone with `SIM_STREAM_URL_TEMPLATE` / `SIM_STREAM_KIND`. An operator can also set a URL per drone in the console.

In the console:

- **Measure distance** (button on the map): click any point to see how far it is from the drone and in which direction. It keeps up as the drone moves. The drone is the selected one, or else the one in the main picture.
- **Right-click the map** to move the swarm. The formation turns to face the direction of travel.
- **Formation palette:** V-shape, grid, perimeter ring, dispersion (spread out over several altitude layers).
- **Constraint sliders:** minimum separation, maximum speed, and how hard drones steer to avoid each other. Changes apply live.
- **Exceptions queue:** only drones with a problem appear. Each has a one-click fix such as "Swap UAV-03 with reserve".
- **Click a drone** (on the map or in the queue) to see its full telemetry.

## Layout

```
backend             Command-centre backend: Spring Boot programs and modules (see docs/backend-design.md)
apps/server         The earlier Node version of the backend; also makes the sample video
packages/contract   Zod schemas + types shared by sim and UI (the wire contract)
apps/sim            Swarm simulator + WebSocket server (Node, pure/immutable core)
  src/math            ENU vectors, local geodesy, seeded RNG
  src/swarm           formations, steering/separation, vitals & fault injection,
                      health/alerts, intent projection, commands, snapshot
  src/server          WS transport: origin allow-list, 4 KB frames, token-bucket rate limit
apps/web            Vite + React + CesiumJS console
  src/scene           imperative Cesium layer (keyed primitive pools, no per-frame rebuilds)
  src/components      health, formation palette, sliders, alert queue, inspector
  src/hooks           WebSocket client with reconnect + contract validation
```

The UI only ever talks to the **contract**. Swapping the simulator for a real fleet gateway (MAVLink/MAVSDK or ROS 2) means producing the same `snapshot` messages and accepting the same commands. The UI doesn't change.

## Live AI detection streams

The console shows whatever the AI reports. It does not care which model or sensor produced it. Every snapshot carries a `detections` array (`packages/contract/src/detection.ts`):

- **Free-form `label` and `sensor`**: "person", "smoke plume", "RF emitter", "crack", "eo", "thermal", "lidar", "rf"... Nothing in the UI is tied to a fixed list.
- **`severity`** (`info` / `warning` / `critical`) drives colour and ordering.
- **`observers`**: the drones seeing it right now, each with its own confidence and an optional image-space `bbox`. Non-imaging sensors leave the box out and show as a chip on the feed.
- **`corroboration`**: `single` (one drone) or `swarm` (independently confirmed by 2+ drones, listed in `confirmedBy`).
- Optional **`position`** (geolocated anomalies get a ring and sightlines on the map) and an optional **`attributes`** bag (temperature, band, plate...), shown verbatim.

### Simulated anomaly stream

The simulator stands in for the AI system and sends anomalies continuously:

- **Ground anomalies** found by the drones' sensors: person, vehicle, heat signature, smoke plume, structural crack, RF emitter, debris. A few are placed at startup. New ones keep appearing near the swarm (`SIM_ANOMALY_SPAWN_PER_MIN`, default 4) and disappear after 45 to 120 s. Each one is reported by one drone at first, then marked swarm-confirmed once a second drone independently sees it.
- **On-board anomalies** from each drone's own models: vibration, battery cell imbalance, compass interference, payload overheat, propeller imbalance. They have a random duration and are reported as resolved when they end (`SIM_ANOMALY_INTERNAL_PER_MIN`, default 0.4 per drone).
- **Your own anomaly types:** set `SIM_ANOMALY_CATALOG=./anomalies.example.json` (in `apps/sim/`). Any label, sensor, severity, size, speed and attributes. The file is validated at startup.

Each drone may also publish `stream: { kind: 'mjpeg' | 'video', url }` (http(s) only). Its feed tile plays that stream with the AI boxes on top. Without a stream, the tile shows a synthetic sensor view marked **SIM**. In the simulator, set `SIM_STREAM_URL_TEMPLATE=https://gw.local/{id}/stream.mjpg`.

The console offers:

- **Live** (default): large video, a map that follows the drone, status, and alerts to review. **Map**: tilted 3D map with movement limits. **All cameras**: every feed. **Camera control**: pointing and video source.
- A feed wall that floats drones seeing something to the top.
- An AI detections panel: swarm-verified vs single-source, confidence, observers.
- An event stream: detected, confirmed by swarm, lost, reacquired, plus health alerts.
- 30-second telemetry sparklines in the drone inspector.

## Commands

| Command | What it does |
|---|---|
| `npm run dev:sample` | Backend, one drone with the sample face video, and the console |
| `npm run dev` | Backend, one drone and the console |
| `npm run dev:node` | The same with the earlier Node server |
| `npm run dev:sim` | Swarm simulator and the console |
| `npm run test:backend` | Runs the backend's tests (needs Docker). With an 80% coverage floor: `cd backend && ./gradlew coverage` |
| `npm test` | Runs every workspace's tests |
| `npm run coverage` | Runs tests with coverage (80% thresholds) |
| `npm run typecheck` | Type-checks every workspace |
| `npm run build` | Builds the console for production into `apps/web/dist` |

## Configuration

Copy the `.env.example` files and adjust:

- `backend/.env.example`: database, Redis, OpenRouter, face matching.
- `apps/sim/.env.example`: host/port, allowed browser origins, number of active and reserve drones, map origin, RNG seed.
- `apps/web/.env.example`: simulator URL and base-map tile server.

The base map uses OpenStreetMap tiles and no Cesium ion token. For production, use a licensed or self-hosted tile and terrain source, and follow the provider's usage policy.

## Notes

- `.npmrc` sets `legacy-peer-deps=true` to work around an npm 10 bug (`Cannot read properties of null (reading 'edgesOut')`) with vitest's optional peer dependencies.
- The server binds to `127.0.0.1` and accepts browser connections only from the origins in `SIM_ALLOWED_ORIGINS`. Put it behind TLS (https/wss) before exposing it beyond localhost. Sessions are held in memory, so restarting the server signs everyone out.

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 0 | Contract, simulator, WS streaming | Done |
| 1 | 3D viewport, stems, links, intent paths, inspector | First cut done |
| 2 | Behaviors: area search (sweep pattern), target tracking, perimeter patrol, relay chaining | Next |
| 3 | Alert rules engine, reserve logistics, alert acknowledge/snooze | Basic version done |
| 4 | Explainability overlays: searched/unsearched coverage heatmap, detection boxes, "why" reason codes | Planned |
| 5 | PX4 SITL + Gazebo, MAVLink gateway, failsafes, persistent audit log | Auth, roles, sites, real drone uplink and persistent audit log done; rest planned |
# dronez
