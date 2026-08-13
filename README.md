# SANCTUM // Mystic Arts Camera

A browser webcam toy that turns hand gestures into Doctor-Strange-style
sorcery — original code and procedurally-drawn visuals only (no show/movie
footage, art, or audio included). Built with [MediaPipe Hands](https://developers.google.com/mediapipe)
for tracking and plain `<canvas>` 2D for every effect.

Everything runs client-side. The one exception worth knowing about: the
"Eye of Agamotto" trick genuinely keeps the last ~2.4 seconds of your own
camera feed in memory (downscaled, in your browser's RAM only) so it can
play them back in reverse — that's what makes the rewind look real instead
of a filter.

## Tricks

| # | Trick | Gesture |
|---|-------|---------|
| I | **Cast** | Point with your index finger and move it — leaves a glowing trail, like drawing a sign in the air. |
| II | **Sling Ring Portal** | Trace a full circle in the air with your fingertip and close the loop. A rotating sigil opens with a warped view of the room inside it. |
| III | **Open Portal** | Hold your palm flat toward the camera and keep it still for a beat. Faster than drawing a full circle. |
| IV | **Whips of Watoomb** | Pinch thumb + index and drag. A pair of crackling energy lashes trail your hand. |
| V | **Eye of Agamotto** | Make a fist and hold it for about a second. The screen visibly rewinds the last couple of seconds, tinted emerald, then snaps back to now. |

The top-right meter fills as you trace a circle, so you can see how close
you are to a full loop before it triggers.

Detection is heuristic (built from hand-landmark distances), tuned for a
hand roughly 30–70cm from the camera in decent light. All thresholds live
in one `CONFIG` object at the top of `app.js` if something needs tuning —
e.g. `circleMinAngle` if the portal circle triggers too easily or not
easily enough.

## Running it locally

Camera access needs a "secure context," so opening `index.html` directly
as a `file://` URL won't work in most browsers. Serve it locally instead:

```bash
# Python 3
python3 -m http.server 8080

# or Node
npx serve .
```

Then open `http://localhost:8080` and click **"Open the Sanctum"** to
grant camera access.

## Putting it on GitHub

```bash
git init
git add .
git commit -m "Sanctum: initial tricks"
git branch -M main
git remote add origin https://github.com/<your-username>/mystic-arts-cam.git
git push -u origin main
```

### Free hosting with GitHub Pages

Since it's fully static, GitHub Pages is the easiest way to get a
shareable HTTPS link (which also satisfies the camera permission
requirement automatically):

1. Push the repo as above. The repo must be **public** for free Pages hosting.
2. On GitHub: **Settings → Pages → Build and deployment → Source: "Deploy from a branch"**, branch `main`, folder `/ (root)`.
3. Wait a minute, then visit `https://<your-username>.github.io/mystic-arts-cam/`.

## Project structure

```
.
├── index.html   # markup: video, fx canvas, rewind canvas, HUD, permission gate
├── style.css    # visual design system (cosmic void / ember gold palette)
├── app.js       # MediaPipe Hands wiring, gesture detection, portal + rewind engine
└── README.md
```

## Tuning ideas

- `CONFIG.circleCloseDist` / `circleMinAngle` — how forgiving the drawn-circle detector is.
- `CONFIG.historyMaxFrames` / `historyCaptureMs` — length and resolution of the rewind buffer (more frames = longer rewind, more memory).
- `CONFIG.palmHoldMs` — how long a flat palm must be held to open a quick portal.
- Swap the palette in `style.css`'s token comment and the hue values in `app.js` (embers, trail, whip, portal rings) for a different color identity.

## Credits & disclaimer

This is an original fan-made coding project referencing spell and artifact
*names* from Doctor Strange lore as flavor text; it contains no copyrighted
artwork, video, or text from the source material. All visuals are
procedurally generated canvas graphics layered over your own live camera
feed.
