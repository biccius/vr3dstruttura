# vr3dStruttura - "la Struttura"

**A workbench for building VR game environments and levels, played with a
Google Cardboard and an EVA01 lightsaber.**

The Struttura ("the Structure") is an empty room where you design, test,
record and watch live what a player does: the phone in a Google Cardboard
tracks the head (full 360 degrees), and the EVA01 lightsaber streams its
orientation over Bluetooth Low Energy. There are no enemies by default: it is
the test bench and the editor from which games are born. Room, saber, player
body, view and objects are all described by one live-editable document, so a
director can reshape the environment while the player is inside it, record
the session and replay it on a timeline.

- `play.html` - the **player**: phone in the Cardboard (with or without the
  BLE saber), or a PC in simulation mode.
- `studio.html` - the **director**, on another PC or phone: live view,
  environment and saber editor with immediate effect, recordings, timeline.
- `index.html` - entry page where you pick the room name.

Player and director find each other through the same **room name**
(`?stanza=...`).

Hardware:

- any Android phone with Chrome (gyroscope required, Web Bluetooth for the
  saber) and a **Google Cardboard**-style viewer;
- the **EVA01 lightsaber** (ESP32-based firmware with an IMU streamed over
  BLE). Without the saber the blade follows the simulation.

> The user interface and most identifiers are in Italian; the labels quoted
> below are the ones you will see on screen.

## Quick start: PC + phone

Double-click **`avvia.bat`** (or `avvia.bat roomname`):

1. a server starts on this PC (http on 8794 for the PC, https on 8795 for
   the phone: without https Chrome does not expose the motion sensors);
2. the player's **QR code** appears, both in the console and in the director
   page ("QR telefono" button): scanning it opens `play.html` on the phone,
   already in the right room;
3. the **director** page opens in the PC browser.

Phone and PC must be on the same Wi-Fi network. On first access Chrome warns
about the certificate (Advanced -> Proceed); for the saber's Bluetooth the CA
must be installed on the phone (`https://<ip>:8795/ca.crt`). The CA in
`dev/certs` is shared with `vr3dtrainer`: if it is already installed, it works
here too. On first run the script creates `dev/.venv` with `cryptography` and
`qrcode`.

## Training mode (Form 1)

When the player enters, the **training menu** appears in front of them: a
path of exercises inspired by LudoSport's Form 1, driven only by the saber
(`js/game/ludo.js`, exercises in `js/game/ludo-esercizi.js`). It is also the
first example of a level built on top of the Struttura.

| gesture | effect |
|---|---|
| touch a tile with the blade tip (0.7 s) | selects the exercise; the blade is off, its trace is shown |
| **roll** the saber around its axis (140 degrees) | ignites the blade and starts the selected exercise |
| hit or touch a yellow box | answers the choices inside the exercise |
| saber held low for 10 s | leaves the exercise and returns to the menu |
| saber pointed at the floor for 10 s, in the menu | closes everything and returns to the start screen |

Exercises: **ATTACCHI** (attacks - first cross: downward, upward, backhand,
lateral cuts; second cross: diagonals and rising cuts), **PARATE** (parries,
first to sixth, with a guide blade), **LEGATURE** (bindings, first and second,
attacking or defending), **RIN E OTTO** (rotations, 40 s), **VELOCE** (ever
shorter time, three mistakes allowed), **ASSALTO** (three bouts against a
droid: OH = point, IH = advantage only).

**DUELLO** (red tile) is the combat mode: five opponents of increasing level -
Novizio, Allievo, Duellante, Campione, Maestro - and the last one wields a
**double-bladed staff**. Each match has three bouts (a deciding bout on a
tie); OH = point, IH = the opponent moves their blade off the centre for a
while, DOPPIO (double hit) = no point. You can strike whenever you like: an
opponent on guard parries with a probability that grows with the level and,
if they parry, they counter; when they open up, a strike in the right
direction always lands. The stronger ones feint and double up; the Maestro
throws two strikes in a row, one per blade. After a defeat you can restart
from the opponent who beat you. Levels are defined in the `AVVERSARI` table
in `ludo-esercizi.js`.

Names and structure follow the official Form 1 course programme; the
**geometry** of cuts and parries (`TEC` table in `ludo-esercizi.js`) is a
reconstruction, not the official method, and should be corrected there by
someone who knows the Form. The phone does not measure translation: targets
and opponent stay at a fixed distance (`game.dist`). Parameters are in the
director's "Allenamento" group (`game.*`); `game.on` = 0 returns to the free
room. Every choice, hit, parry and result is logged as a `ludo` event. The
director sees the player but NOT the tiles, targets and opponent: those exist
only on the player's page.

## Trying it on a PC only

    python dev/server.py            (port 8794)

Then open `http://localhost:8794/studio.html` in one window and
`http://localhost:8794/play.html` in another, choosing "SIMULAZIONE (PC)".
Without the server (pages served from static hosting) the two pages still
talk to each other, but only between tabs of the same browser.

Simulation controls: drag = head, Shift+drag or right button = saber,
WASD = walk, arrows = head, IJKL = saber, Q/E = roll, R = recenter.
Scripted gestures (360 turn, downward cut, figure eight...) can be launched
from the top panel or from the director ("MISURE" tab).

## Publishing (FTP, cPanel + PHP)

Upload **the whole folder** as is, except `dev/` and `.git/`.
No build step, no process to keep running.

1. `data/` must be writable by PHP (usually it already is; otherwise set
   permissions to 755 or 775 from the File Manager).
2. In `api/config.php` you can set `$VT_CHIAVE`: from then on pages must be
   opened with `?k=<key>` and nobody else can read or write.
3. **https** is required: without it Chrome provides neither the sensors nor
   Bluetooth.
4. Check: `https://.../vr3dtest/api/relay.php?ping=1` must answer
   `{"ok":1,...,"scrivibile":1}`.

`api/relay.php` has NOT been tested on a real server (there is no PHP on the
development PC): it was written alongside `dev/server.py`, which is tested.
On first upload, verify step 4 and run a test live session.

## How it works

A single data model runs through everything.

- **World document** (`js/core/world.js`): room, saber, player, view, debug,
  objects. A change is a patch `{p:'saber.len', v:0.9}`.
- **Pose** (`js/core/pose.js`): 18 numbers per frame - head, eyes, saber and
  hand in the room, blade, angular velocity, torso.
- **Stream**: JSON lines (`m` header, `w` world, `p` patch, `f` pose,
  `e` event, `s` statistics). The same lines go to the director and to the
  log: the recording is the live stream, and vice versa.

```
sensors / BLE saber / simulation             js/input/
        -> pose (+ arm model)                js/core/pose.js
        -> three.js scene -> stereo          js/core/scene.js, render.js
        -> log (IndexedDB, .jsonl)           js/rec/recorder.js
        -> transport 'st'  ----------------> director: session -> scene, timeline
           transport 'ct'  <---------------- director: patches and commands
```

The **transport** (`js/net/transport.js`) is an interface with two
implementations: `locale` (BroadcastChannel) and `http` (`api/relay.php`: one
append-only file per channel, read with long polling; the `st` channel file
is already the recording and is archived into `data/rec/` at every new
session). A future WebSocket would be a third object with the same methods.

The **hand position** does not come from the saber (which only sends its
orientation): `VT.Pose.braccio` derives it from how an arm would hold the
saber in that attitude. DIAGONAL fist grip (the hilt crosses the palm from
the little finger, near the wrist, to the base of the index finger); the
wrist bends only within real limits, separate for flexion/extension and
radial/ulnar deviation (`player.wristFlex/Ext/Rad/Uln`); beyond that, the
forearm rotates. The **elbow** is a hinge: with shoulder and wrist fixed, the
elbow lies on the circle allowed by the upper arm and forearm lengths,
pointing outwards, down and slightly back (forwards if the hand rises above
the shoulder), bending at most 145 degrees; wrist and elbow adjust each other
for a few iterations and the wrist stays within its limits. An elliptical
torso keeps hand and elbow out of the body: a hand carried to the other side
passes in front of the chest. All numbers live in the document (`player.*`)
and can be tuned live.
The arm is a single piece from shoulder to wrist, with no flat cuts: open
tubes and spherical joints. `player.body` = 1 also draws shoulders and chest
(in the sleeve colour), so looking down the arm is attached to a body.

**Hand and arm** are shown with `player.hands` = 1 (player and director); at
0 only the saber remains in space. The hand is a child of the saber, so the
grip never slips; upper arm and forearm join shoulder, elbow and wrist.

**Recentering**: with `player.recenter` = 1, holding the blade pointed forward
(within 15 degrees of the horizon, within 45 of the gaze, steady) for
`player.recenterSec` seconds realigns the saber to the gaze. A green ring in
front of the eyes fills up while holding. With the real saber it calls
`SaberBLE.recenter()`; the BLE modules' own gesture is disabled, so there is
a single command, tunable from the director.

**Saber zero and reversed strikes**: when the countdown ends, the zero is
reliable only with the blade held in hand, horizontal and pointing forward.
With the saber resting or vertical, "forward" can end up rotated by as much
as 180 degrees: the drawn blade ends up behind and cuts appear reversed
(recording `prova_20261114_175317`: 175 degrees). In that case the viewer
shows **PUNTA LA LAMA AVANTI** ("point the blade forward"): the hold is the
same as `player.recenterSec`, with wider thresholds, and the warning
disappears at the first realignment. The `avanti_spada` event in the log
reports how the zero was obtained (`zero`: lama, presa, nessuno - blade,
grip, none).

**Cardboard stereo**: as in the other vr3d* projects, `view.shift` = -109 px
(alignment: negative brings the two images closer, centre separation =
width/2 + shift), `view.fov` = 104, `view.ipd` = 0.064 m (depth, equivalent to
`vr_distance_px` 70). They can be tuned live from the director, "Vista"
group. Documents saved earlier (shift 0, fov 95) are migrated to the new
values.

The `js/vendor/saber-ble/` modules are **copied** unchanged from
`vr3dtrainer_web` (connection, calibration, fusion, countdown);
`js/vendor/param-schema.js` and `saber_config.txt` are extracted from the
same project. To realign them: copy the folder again and regenerate the
schema.

## Performance (phone in the viewer)

- room in `MeshBasicMaterial`, no per-pixel lighting, no real shadows (the
  blade's shadow is a ribbon on the floor), no allocations in the frame loop;
- antialiasing off on high-density screens, adaptive resolution
  (`view.prMax`, `view.prMin`, `view.fpsMin`);
- a patch rebuilds only the section it touches;
- 30 poses/s go over the network (`?hz=`), batched every 100 ms; if the
  network cannot keep up, old poses are dropped, never patches or events.
  The log on the phone stays complete (one pose per frame).

To lighten the load: `room.horizon` 0, `saber.glow` 0, `saber.trail` 0,
`view.prMax` 1.

## URL parameters

| page | parameter | |
|---|---|---|
| all | `stanza=name` | joins player and director in the same room |
| all | `net=auto\|http\|locale\|off` | transport (auto: server if available) |
| all | `k=key` | if `$VT_CHIAVE` is set |
| play | `hz=30` | poses per second over the network |
| play | `mono=1`, `stereo=1` | forces the view mode |
| play | `grezzi=1` | raw sensor alpha/beta/gamma in the log |
| play | `auto=sim` | enters simulation immediately |
| studio | `apri=<sid>` | opens a recording stored in this browser |
| studio | `rec=<name>` | opens a recording stored on the server |

## Known limitations

- Not yet tested with the real saber and a real phone: so far only PC
  simulation (player + director, http and local transport).
- The player's position in the room is fixed (`player.x/z`) or moved by the
  simulation: the phone does not measure translation.
- The "delay" shown in the director compares the two devices' clocks: for a
  real measurement use "misura ritardo" (round trip).
