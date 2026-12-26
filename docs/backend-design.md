# Dronez backend design

How drones, command centres and organisations connect, and how a face in the video becomes a decision by a person.
Code: `backend` (Java 21, Spring Boot 4). Message formats: `packages/contract/src`. Running it: [README](../README.md).

## 1. How people in different command centres see the same drone

Nobody connects to the drone. The drone connects out to the server, and so does every console.

```
 Drone (any network)                  Server (one or more nodes)               Command centres (any location)
 +-----------------+   WSS /ingest   +--------------------------+   WSS /ws    +--------------------+
 | position, video | --------------> | node A --+               | -----------> | Hyderabad console  |
 | runs commands   | <-------------- |          | Redis bus     |              +--------------------+
 +-----------------+  commands       | node B --+               | -----------> +--------------------+
                                     |   PostgreSQL + pgvector  |              | Hosur console      |
                                     +--------------------------+              +--------------------+
```

1. **The drone dials out** over TLS with its own secret key. This works behind mobile-network NAT and needs no open port on the drone. The key alone decides which organisation, site and drone it is; nothing the drone sends can change that.
2. **It sends its position** about 5 times a second, plus JPEG pictures.
3. **The receiving node publishes** each update on the bus. Any node with a console watching that site picks it up, so the drone and the operator can be on different nodes.
4. **Each console gets the full live picture** 5 times a second: position, battery, alerts, detections.
5. **What a user may see** is worked out on the server for every request, and rechecked every 5 s on open connections.

| Practice followed | Here |
|---|---|
| Encrypted links, device-initiated | WSS; TLS ends at your load balancer |
| One credential per device, revocable | Key stored as a hash; a revoked drone is cut off within about 4 s, even if it only sends video |
| Open coordinate standard | WGS-84 latitude/longitude. Altitude is metres above the take-off point |
| The server's clock decides freshness | A drone silent for 3 s shows as "No contact", never as live |
| Least privilege | Organisation, then command centre, then site, then role |
| Commands can be traced and expire | Unique id, 3 s expiry, confirmation by the drone, audit log |

This is the usual architecture for fleet systems. It is not a certified implementation of a named standard: MAVLink and Remote ID (ASTM F3411) are not included. A MAVLink bridge would run on the drone's companion computer and speak the `/ingest` messages.

## 2. Organisations and access

`organisation (tenant) -> command centres -> sites -> drones`

- A user belongs to one organisation, and optionally to one command centre. They see only the sites granted to that centre. Users without a centre see every site.
- **viewer** watches. **operator** also sends commands and reviews matches. **admin** also manages the watchlist and reads the audit log, and must be organisation-wide.

Organisations are kept apart twice:

1. Every table key starts with `tenant_id`, and every query runs in a transaction bound to one organisation.
2. PostgreSQL row-level security applies the same rule in the database. The server signs in as a role that cannot bypass it, and refuses to start if given the owner's login.

A forgotten filter in the code therefore returns nothing, not another customer's data. Bus channel names start with the organisation too.

## 3. From video to a face match

| Step | What happens |
|---|---|
| Sample | One picture every 0.6 s. The newest wins; there is no queue |
| Detect | YuNet finds faces of at least 32 px. Up to 8 per picture |
| Enhance | Faces under 112 px: enlarge, stretch contrast, sharpen. No generative AI |
| Match | SFace turns the face into 128 numbers, compared with the watchlists assigned to that site |
| Agree | At least 3 samples must name the same person, with an average similarity of 0.45 or more |
| Alert | A `pending` sighting appears on every console watching the site, with camera, enhanced and enrolled pictures |
| Decide | An operator chooses *Same person* or *Not this person*. The decision is recorded |

**Why matching does not use OpenRouter.** Its model list (checked December 2026) has no face-recognition or face-embedding model. A chat model asked "is this the same person?" gives an answer with no measurable error rate. So matching uses local models built for it, and face templates never leave your server.

**What OpenRouter does.** After an alert, a vision model comments on the picture: usable or not, a real person or a poster, what is around. It never decides who someone is, is never sent the person's reference, and cannot delay an alert. It is called only when `OPENROUTER_API_KEY` (or `OPENROUTER_KEY`) is set, the OpenRouter account has credits, and the organisation has `aiAssist: true`, and only providers that keep no data are allowed.

**Why no generative enhancement.** Such models invent plausible detail, which can make a stranger look like the person on the list.

**Measured accuracy (a small check, not a benchmark).** On a few public-domain NASA photos, the same person scored 0.43 to 0.81 with faces of 32 px or more. Strangers stayed at or below 0.26, apart from one 31 px face at 0.52 in a group that includes the enrolled person. Below 28 px results are unreliable. Before real use, test with your own camera, height, light and a representative mix of people, then set `FACE_MATCH_THRESHOLD`.

**Find person.** This page looks for up to 10 people in a video file or a live stream with the same models and threshold. The browser plays the source and sends a picture every 0.4 to 0.6 s (less often for files above 4 minutes), so the video itself is never uploaded. When the server is busy, a live source skips pictures instead of queueing them. In a file, a match seen only briefly is looked at again more closely before the result is given. Three matching pictures close together count as a find. The search goes in the audit log.

**Privacy.**

- Faces that match nobody are never stored; they stay in memory for seconds.
- Enrolment needs a legal basis and an expiry date. Use a case reference, not a name.
- Removing or expiring a person also erases their sightings and pictures.
- Every enrolment, picture view and decision goes in the audit log.

Biometric identification is regulated in most countries, including under India's DPDP Act. Get legal advice before using it on the public.

## 4. Commands

`console -> role and site check -> geofence -> control lease -> audit -> drone -> confirmation -> console`

- One operator controls a site at a time, until 60 s after their last command. **Return to base ignores the lease**: anyone allowed to command can bring a drone home.
- The drone refuses a command older than 3 s, judged by the server's clock.
- No confirmation within 5 s is shown to the operator as a problem.
- *Move to* is refused when more than one drone is online, because they would fly to the same point.

## 5. API

| Endpoint | For | Purpose |
|---|---|---|
| `POST /api/login`, `/api/logout`, `GET /api/session` | all | Session (organisation, username, password) |
| `GET /api/sites` | all | Sites this user may see |
| `GET /api/locations` | all | Latest position of every visible drone |
| `GET /api/sites/:site/drones/:drone/track?minutes=30` | all | Position history |
| `WS /ws?site=` | all | Live picture; commands for operators and admins |
| `POST /api/video/ticket`, `GET /api/video/stream?ticket=` | all | Live video, single-use ticket |
| `GET /api/sites/:site/sightings`, `/api/sightings/:id/image/original`, `.../image/enhanced` | all | Matches and their pictures |
| `GET /api/sightings/:id/reference`, `POST .../review` | operator, admin | Enrolled photo, decision |
| `GET /api/watchlists`, `GET`/`POST /api/subjects`, `DELETE /api/subjects/:id` | admin | Watchlist |
| `GET /api/subjects/:id/photo` | admin | Enrolled face |
| `POST /api/subjects/find?id=A&id=B` | admin | Which of these people (up to 10) are in this JPEG? One picture of a video or stream at a time; nothing is stored |
| `GET /api/audit` | admin | Who did what |
| `WS /ingest` | drones | Position, pictures, commands |

## 6. Programs, modules and scaling

Three programs, each started as many times as needed. They share nothing but PostgreSQL and Redis.

| Program | Job | Add copies when |
|---|---|---|
| `gateway-service` (8790) | Sign-in, REST, live view, video for the consoles | more people are watching |
| `ingest-service` (8791) | Drone connections; checks what drones say, stores positions | more drones are connected |
| `face-service` | Finds, enhances and matches faces | more drones have face recognition. By far the most processor use |

- **Face workers share the drones out themselves.** Each drone belongs to one worker through a short lease in Redis. When a worker stops, another takes its drones over.
- **Any drone can be on any ingest node.** A drone that connects twice keeps only the newest connection, across nodes.
- **Shared by all copies:** sign-in limits, control of a site, sessions, video tickets. **Per copy:** the general limit of 600 requests a minute per address, and the caps on open consoles and video streams.
- **PostgreSQL and Redis are single here.** They are the next thing to make redundant (a managed service, for example). Redis holds only live data, but while it is away nothing is live. Keep it on a private network: the programs trust what is on it. After an outage the consoles catch up by themselves.
- **Keep the machines' clocks synchronised (NTP).** A drone counts as lost after 3 s without news. A difference over 1 s is logged.

| Shared module | Contains |
|---|---|
| `common` | Messages, limits, geography |
| `messaging` | Redis: live updates, drone leases, shared limits |
| `data-repo` | Tables, row-level security, all database access |
| `face-engine` | The two face models and picture handling |
| `common-server` | WebSocket sending, connection guards, timers |
| `provision-cli` | Command line for organisations, drone keys and face models |
| `integration-tests` | Several copies of every program against a real PostgreSQL and Redis |

Health is at `/actuator/health` and metrics at `/actuator/prometheus` on ports 9790, 9791 and 9792. Do not expose those ports.

## 7. Limits and next steps

- **Built for one drone per site first.** Several can connect and be seen, but there are no formations or collision avoidance between real drones.
- **Video is relayed as JPEG pictures**, about 5 a second. This is simple and fine for a few viewers. For many viewers or high frame rates, add a WebRTC media server.
- **A face's map position is an estimate** from camera angle and height over flat ground.
- **Not included yet:** single sign-on, two-factor sign-in, a web page for managing organisations, MAVLink, recording video.
