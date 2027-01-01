<div align="center">

<img width="100%" src="https://capsule-render.vercel.app/api?type=waving&color=0:0F172A,50:155E75,100:06B6D4&height=220&section=header&text=Push-Ups%20Counter&fontSize=52&fontColor=FFFFFF&animation=fadeIn&fontAlignY=38&desc=A%20webcam%20push-up%20counter%20that%20runs%20in%20your%20browser&descAlignY=58&descSize=20" alt="Push-Ups Counter — a webcam push-up counter that runs in your browser" />

<br />

<a href="https://lironaytek.github.io/Push-Ups/">
  <img src="https://img.shields.io/badge/Live%20Demo-06B6D4?style=for-the-badge&logo=githubpages&logoColor=white" alt="Live demo" />
</a>
<a href="https://github.com/LironAytek/Push-Ups">
  <img src="https://img.shields.io/badge/GitHub-0F172A?style=for-the-badge&logo=github&logoColor=white" alt="GitHub repository" />
</a>

<br />
<br />

<img src="https://img.shields.io/badge/JavaScript-323330?style=flat-square&logo=javascript&logoColor=F7DF1E" alt="JavaScript" />
<img src="https://img.shields.io/badge/TensorFlow.js-FF6F00?style=flat-square&logo=tensorflow&logoColor=white" alt="TensorFlow.js" />
<img src="https://img.shields.io/badge/MoveNet-155E75?style=flat-square" alt="MoveNet" />
<img src="https://img.shields.io/badge/Tailwind%20CSS-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
<img src="https://img.shields.io/badge/daisyUI-0F172A?style=flat-square" alt="daisyUI" />

</div>

## About

**A webcam push-up counter that runs entirely in your browser — no app, no sign-up, no touching your phone mid-set.**

<div align="center">

<a href="https://lironaytek.github.io/Push-Ups/">
  <img width="100%" alt="Push-Ups Counter project preview" src="https://github.com/user-attachments/assets/4045c4da-3103-40af-a890-b13352d4fe6f" />
</a>

**[Try the live demo](https://lironaytek.github.io/Push-Ups/)**

</div>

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

<div align="center">

<sub>Built by <a href="https://github.com/LironAytek">Liron Aytek</a> — building, learning, and improving one project at a time.</sub>

<img width="100%" src="https://capsule-render.vercel.app/api?type=waving&color=0:06B6D4,50:155E75,100:0F172A&height=120&section=footer" alt="" />

</div>
