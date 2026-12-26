# Push-Ups

**A webcam push-up counter that runs entirely in your browser — no app, no sign-up, no touching your phone mid-set.**

### ▶ [Try the live demo](https://lironaytek.github.io/Push-Ups/)

<img width="1332" height="867" alt="Project preview" src="https://github.com/user-attachments/assets/4045c4da-3103-40af-a890-b13352d4fe6f" />

## What it does

Prop your phone in front of you or at your side, pick a plan, and start pushing. The camera tracks your shoulders, elbows and wrists, and every clean rep is counted automatically — with a beep and a vibration so you never have to look at the screen.

- **3 workout plans** — Easy, Normal and Hard, each with sets and timed rests
- **Custom goal mode** — set any target up to 500 reps
- **Live skeleton overlay** — green for up, red for down, so you can see your form
- **Works from the front or the side** — both elbows are tracked when visible
- **Screen stays awake** during your workout (Wake Lock API)
- **100% private** — pose detection runs locally in your browser; no video ever leaves your device

## How it works

Built with [TensorFlow.js](https://www.tensorflow.org/js) and the [MoveNet](https://www.tensorflow.org/hub/tutorials/movenet) pose-detection model. For each video frame, the app measures the angle at your elbows: below a threshold means you're down, above it means you're up — one full cycle is one rep.

To keep the count honest, the angles are smoothed over time, keypoints below a confidence threshold are ignored, and a minimum time between reps prevents double-counting. All the tuning values live in one `CONFIG` object at the top of `script.js`, so sensitivity is easy to adjust. The project shares its [code style](CODE_STYLE.md) with Daily Learn: lettered sections, `CONFIG` / `STATE` / `ELEMENTS` naming, `camelCase` locals and `on...` event handlers.

## Tech stack

- Vanilla JavaScript, HTML and CSS (Tailwind CSS v4 + daisyUI)
- TensorFlow.js + MoveNet Lightning
- Hosted on GitHub Pages

## Run it locally

```bash
git clone https://github.com/LironAytek/Push-Ups.git
cd Push-Ups
# serve the folder with any static server, e.g.:
npx serve .
```

A camera and a secure context (HTTPS or localhost) are required.

## Why I built this

I'm learning Full Stack development, and I wanted a portfolio project that solves a real problem I have: counting reps at home without breaking my form to tap a screen. This project taught me pose detection, real-time video processing in the browser, and how much tuning "simple" counting actually takes.

Feedback and issues are welcome — and if it counted your reps correctly, a star is appreciated ⭐
