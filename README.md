# Houston Kart Sim

An indoor kart racing simulator for Windows and macOS: realistic kart physics, AI racers with an adjustable skill slider, a pit lane with formation laps, adult / junior / drift karts, a garage for your kart and helmet, night races with LED barriers, helmet and TV-broadcast cameras, V10 / V8 / V6-turbo engine sounds, a worldwide lap-time leaderboard and live online races.

![Houston Kart Sim](docs/screenshot.jpg)

## Play in your browser

**https://4d1t-codezz.github.io/houston-kart-sim/** — nothing to install. Works in Chrome, Edge, Safari and Firefox on a laptop or desktop with a keyboard or gamepad. Your best laps and settings are saved in that browser.

## Install

**Windows:** open PowerShell and run:

```powershell
irm https://raw.githubusercontent.com/4d1t-Codezz/houston-kart-sim/main/install.ps1 | iex
```

**Mac:** open Terminal and run:

```bash
curl -fsSL https://raw.githubusercontent.com/4d1t-Codezz/houston-kart-sim/main/install.sh | bash
```

Each installer downloads the latest release, installs it, and starts the game. Run the same line again to update.

Prefer to download by hand? Grab the latest build from the [Releases page](https://github.com/4d1t-Codezz/houston-kart-sim/releases/latest):

- **Windows:** `Houston-Kart-Sim-Setup.exe`. Windows may show "Windows protected your PC" because the app isn't code-signed; click **More info → Run anyway**.
- **Mac:** `Houston-Kart-Sim-mac-arm64.dmg` (Apple Silicon) or `-x64.dmg` (Intel). The app isn't notarized, so the first time, right-click it and choose **Open**, or allow it under **System Settings → Privacy & Security**.

## Controls

| Action | Keys |
| --- | --- |
| Throttle / brake (hold brake at a stop to reverse) | W / S or ↑ / ↓ (Space also brakes) |
| Steer | A / D or ← / → |
| Look left / right | Q / E |
| Camera (helmet, chase, trackside, broadcast) | C |
| Restart from the grid | T |
| Marshal reset | R |
| Sound on/off | M |
| Menu | Esc |
| Fullscreen | F11 (Windows) · Ctrl+Cmd+F (Mac) |

A gamepad works too: right trigger throttle, left trigger brake, left stick steer.

## Sessions

- **Practice:** a 12-lap session. You start in the pits (13 mph limiter), drive out and set laps; after lap 12 the chequered flag comes out. Stop in a pit box (any time, to end early) to see your lap list.
- **Race:** the field leaves the pits one by one for a rolling start. Follow it round single file, pair up two by two on the last straight (a blue marker on the track shows your slot), and the race goes green as the pole kart crosses the line. The AI drivers race you hard but leave room: they hold their lane side by side, back off rather than punt you, and give way when there is no space. After the flag, do a cool-down lap and stop in the pits for the results. **Reverse grid** puts the fastest drivers at the back.
- **Standing start (race option):** the field lines up on the grid instead. Five red lights come on one a second and go out after a random wait. Go when they go out: the game shows your reaction time. Throttle already down when the lights go out is a jump start, and the kart is held for 1.5 s. The AI drivers react too, the better ones quicker.
- **AI skill:** Rookie to Alien, plus Legend (101 to 120). Legend drivers use their own tighter racing line, worked out for the kart they're driving, corner right at the grip limit, and get on the throttle and brakes harder. At 120 an Adult kart laps around 27.9, about the real lap record and nearly two seconds quicker than Alien.
- **Reverse layout:** drive the whole track the other way round, pit lane included. Reverse has its own leaderboard and ghost laps.
- **Timing:** the track record is shown under your best: the fastest lap anyone in the world has posted for your kart class and direction (enter a driver name in the menu and your record laps are shared automatically), or a faster AI lap on this computer. Each sector shows its time and how much faster or slower it was than the record lap's sector, F1-style (purple = quicker than the record, green = your best this session, yellow = slower), and the live delta counts against the record. In practice the ghost kart drives the record lap. In races, a strip along the top shows the time gaps to the karts around you.
- **Drift kart:** hard rear tyres that slide on the throttle. Catch a slide with opposite lock and balance it on the throttle to hold the drift; lift to straighten up. Steer into the slide and you'll spin.
- **Handling:** the simple rental-kart grip model: the kart grips up to a fixed limit, runs wide past it, and the rear steps out if you ask too much of it. Brake before the corner, turn in, and get back on the throttle at the apex.
- **Super kart:** a second take on the adult kart. Grip builds with speed, so T5 is flat out. Turn in faster than the corner allows and the fronts wash out until you've slowed to the corner's speed, then the rear steps out. A quick tap on the brake key works like a real squeeze of the pedal, and turning never slows you down for free, so the brakes have to do it.
- **Tune:** the Tune button (top right) opens live sliders for grip, turn-in sharpness, brakes, steering lock and keyboard steering speeds. Settings save per kart class; laps driven with changed settings don't count for the leaderboard or track record. "Copy settings" copies your changes to send back.
- **Pit lane:** walled off from the track, opening onto it only at the entry and the exit, and modelled on the real one: two queues either side of the marshals' counter with STOP/GO cards, spare karts parked on the blue stalls, chevron walls, and the marshals hold you until the kart ahead has gone.
- **Garage:** pick your kart colour, accent, livery (carbon, gloss, split, stealth), number, helmet colours and design, and suit colour.
- **Night race:** the hall lights go down and every barrier lights up as an animated LED display.

## Online play

- **World leaderboard:** enter a driver name in the menu; your best laps are posted automatically, and the menu shows the top 10 for your kart class.
- **Online races:** choose **Online race**, then **Quick race** (everyone in the public lobby), **New room** (share the 6-letter code with friends) or **Join** a code. The first driver in the room is the host and starts the race. Up to 6 drivers, 12 laps.

Online features use a free [Supabase](https://supabase.com) project. To run your own backend: create a project, paste [`docs/supabase-setup.sql`](docs/supabase-setup.sql) into its SQL editor, then add two repository secrets, `HKS_SUPABASE_URL` (the project URL) and `HKS_SUPABASE_KEY` (the publishable/anon key), and push a new version tag. Without them the game still works fully offline.

## Build from source

```bash
npm install
npm start              # run the game
npm run dist:mac       # Mac .dmg/.zip in dist/
npm run dist:win       # Windows installer in dist/
```

Releases are built by GitHub Actions whenever a tag like `v1.0.1` is pushed.

## About

The kart and driver 3D model is a licensed asset (CGTrader, royalty-free license). It ships inside the built app only; the repository holds an encrypted copy that release builds decrypt with a private key. Builds from source without that key use the built-in karts.


Unofficial fan project, not affiliated with or endorsed by any karting company. The layout is traced from a publicly posted track map, so corner radii are approximate. Code is MIT licensed.
