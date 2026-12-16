/* ==================================================================
   Push-Up Counter logic
   ------------------------------------------------------------------
   - MoveNet detects the user's pose through the camera.
   - Elbow angles drive push-up counting and the green / red skeleton cue.
   - Preset plans advance through rep ladders with timed rests and skip.
   - A custom single-goal mode remains available.
   ================================================================== */


/* ==================================================================
   A. CONFIG  -  change values here, no need to touch the rest
   ================================================================== */
const PLANS = Object.freeze({
  easy: {
    name: 'Easy',
    sets: [5, 10, 15],
    restSeconds: 30,
    description: 'Sets: 5 → 10 → 15 reps. Rest 30 seconds between sets.'
  },
  normal: {
    name: 'Normal',
    sets: [5, 10, 15, 20, 20],
    restSeconds: 25,
    description: 'Sets: 5 → 10 → 15 → 20 → 20 reps. Rest 25 seconds between sets.'
  },
  hard: {
    name: 'Hard',
    sets: [5, 10, 15, 20, 15, 20, 15],
    restSeconds: 20,
    description: 'Sets: 5 → 10 → 15 → 20 → 15 → 20 → 15 reps. Rest 20 seconds between sets.'
  }
});

const CHANGELOG = document.querySelector(".app-updates")

CHANGELOG.addEventListener("mouseenter", () => {
  CHANGELOG.textContent = "Check out what's new!";
  CHANGELOG.addEventListener ("mouseleave", () => {
      CHANGELOG.textContent = "Dev ChangeLog";
  })
})

const CONFIG = {
  /* ---- Custom goal ---- */
  PROMPT_TEXT:    'How many push-ups is your custom goal?',
  DEFAULT_TARGET: 20,
  MAX_TARGET:     500,

  /* ---- Counting sensitivity ---- */
  // Elbow angle in degrees: 180 = arm fully straight, ~90 = bent at a right angle.
  DOWN_ANGLE: 105,        // elbow must bend BELOW this to count as "down".
                          // Raise slightly for shallow reps; lower for deeper reps.
  UP_ANGLE:   155,        // elbow must straighten ABOVE this to count as "up".
  MIN_REP_MS: 500,        // ignore "reps" faster than this (blocks double counts)
  SMOOTHING_FRAMES: 6,    // average more frames to reduce noisy angle estimates
  MIN_KEYPOINT_SCORE: 0.25, // minimum confidence for shoulder, elbow and wrist
  DRAW_MIN_KEYPOINT_SCORE: 0.18, // draw faint but useful skeleton points at lower confidence
  POINT_SMOOTHING: 0.38,  // 0..1; higher follows each new frame more quickly

  /* ---- Body position check ---- */
  // Do not require a horizontal torso. The detector accepts front, side and
  // diagonal views; this is intentionally disabled for front-facing setups.
  REQUIRE_HORIZONTAL_BODY: false,
  MAX_BODY_TILT_DEG: 70,

  /* ---- Start & finish ---- */
  START_DELAY_SECONDS: 5, // countdown after pressing Start, to get into position
  STOP_AT_TARGET: true,   // stop counting once the goal is reached
  BEEP_ON_REP: true,      // short beep per rep (long beep at the goal)
  VIBRATE_ON_REP: true,   // phone vibration (not supported on iPhone Safari)
  KEEP_SCREEN_AWAKE: true,// ask the phone not to sleep while counting

  /* ---- Camera ---- */
  START_FACING: 'user',   // 'user' = front camera, 'environment' = back camera
  MIRROR_FRONT_CAMERA: true, // selfie-style mirror for the front camera
  CAMERA_WIDTH:  960,
  CAMERA_HEIGHT: 720,

  /* ---- AI model ---- */
  MODEL_TYPE: 'lightning',// 'lightning' = faster (phones) | 'thunder' = more accurate

  /* ---- Skeleton drawing (set DRAW_SKELETON:false to hide it) ---- */
  DRAW_SKELETON: true,
  SKELETON_LINE_COLOR:  '#3ddc84',
  SKELETON_POINT_COLOR: '#ffffff',
  SKELETON_LINE_WIDTH:  3,

  /* ---- Texts shown to the user (translate them here!) ---- */
  TEXT: {
    loadingModel:  'Loading model...',
    modelReady:    'Ready. Press Start.',
    openingCamera: 'Opening camera...',
    getReady:      'Get into push-up position...',
    counting:      'Go! Counting...',
    goalReached:   'Goal reached! Great work!',
    noBody:        'Cannot see you. Move back so your whole body fits.',
    noArm:         'Arms not clear yet. Move back slightly and keep your shoulders, elbows and wrists in view.',
    notHorizontal: 'Move into a comfortable push-up position...',
    stopped:       'Stopped. Press Start to continue.',
    cameraError:   'Camera error: ',
    needHttps:     'The camera only works on HTTPS or localhost. See README.txt.',
    modelError:    'Could not load the AI model. Check your internet connection and reload.'
  },

  SHOW_DEBUG: false        // shows live angle + stage at the bottom of the page
};


/* ==================================================================
   B. GOAL PROMPT
   Runs when this file loads, after the page markup and AI libraries
   have been parsed but before the model initialization begins.
   ================================================================== */
function askForTarget() {
  let message = CONFIG.PROMPT_TEXT;
  while (true) {
    const answer = window.prompt(message, String(CONFIG.DEFAULT_TARGET));
    if (answer === null) return null;
    const number = Number.parseInt(answer, 10);
    if (Number.isInteger(number) && number > 0 && number <= CONFIG.MAX_TARGET) return number;
    message = 'Please enter a whole number between 1 and ' + CONFIG.MAX_TARGET + '.\n\n' + CONFIG.PROMPT_TEXT;
  }
}


/* ==================================================================
   C. STATE & ELEMENT LOOKUPS
   ================================================================== */
const state = {
  currentPlan: 'easy',
  target: PLANS.easy.sets.reduce((sum, reps) => sum + reps, 0),
  count: 0,
  setCount: 0,
  planSetIndex: 0,
  stage: 'unknown',
  poseDirection: 'neutral',
  counting: false,
  running: false,
  resting: false,
  facing: CONFIG.START_FACING,
  detector: null,
  stream: null,
  rafId: null,
  session: 0,
  angleBuffer: [],
  lastRepTime: 0,
  wakeLock: null,
  audioCtx: null,
  skeletonPairs: [],
  smoothedKeypoints: Object.create(null),
  confettiParticles: [],
  confettiFrame: null,
  goalCelebrated: false,
  restTimer: null,
  restDeadline: 0
};

// Elements are looked up once the page is ready (see section K).
const el = {};
function findElements() {
  el.stage = document.getElementById('js-stage');
  el.video = document.getElementById('js-video');
  el.canvas = document.getElementById('js-overlay');
  el.ctx = el.canvas.getContext('2d');
  el.message = document.getElementById('js-message');
  el.poseIndicator = document.getElementById('js-pose-indicator');
  el.count = document.getElementById('js-count');
  el.target = document.getElementById('js-target');
  el.bar = document.getElementById('js-progress-bar');
  el.setProgress = document.getElementById('js-set-progress');
  el.status = document.getElementById('js-status');
  el.debug = document.getElementById('js-debug');
  el.start = document.getElementById('js-start');
  el.reset = document.getElementById('js-reset');
  el.switchCam = document.getElementById('js-switch-camera');
  el.change = document.getElementById('js-change-target');
  el.planSummary = document.getElementById('js-plan-summary');
  el.planDescription = document.getElementById('js-plan-description');
  el.planButtons = Array.from(document.querySelectorAll('[data-plan]'));
  el.restPanel = document.getElementById('js-rest-panel');
  el.restNextSet = document.getElementById('js-rest-next-set');
  el.restTimer = document.getElementById('js-rest-timer');
  el.skipRest = document.getElementById('js-skip-rest');
  el.confetti = document.getElementById('js-confetti');
  el.confettiCtx = el.confetti ? el.confetti.getContext('2d') : null;
}


/* ==================================================================
   D. SMALL HELPERS
   ================================================================== */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

// Angle (degrees) at point B formed by the lines B->A and B->C.
// For an elbow: A = shoulder, B = elbow, C = wrist.
function angleBetween(a, b, c) {
  const abx = a.x - b.x, aby = a.y - b.y;
  const cbx = c.x - b.x, cby = c.y - b.y;
  const mag = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (!mag) return null;
  const cos = clamp((abx * cbx + aby * cby) / mag, -1, 1);
  return Math.acos(cos) * 180 / Math.PI;
}

// Short beep using the browser's audio (no sound file needed).
function beep(frequency = 880, durationMs = 90) {
  if (!CONFIG.BEEP_ON_REP || !state.audioCtx) return;
  try {
    const osc = state.audioCtx.createOscillator();
    const gain = state.audioCtx.createGain();
    osc.frequency.value = frequency;
    gain.gain.value = 0.15;
    osc.connect(gain);
    gain.connect(state.audioCtx.destination);
    osc.start();
    osc.stop(state.audioCtx.currentTime + durationMs / 1000);
  } catch (e) { /* sound is optional, ignore errors */ }
}

function vibrate(pattern) {
  if (CONFIG.VIBRATE_ON_REP && navigator.vibrate) navigator.vibrate(pattern);
}


/* ==================================================================
   E. CAMERA
   ================================================================== */
async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error(CONFIG.TEXT.needHttps);
  }
  stopCamera();

  state.stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: state.facing,
      width:  { ideal: CONFIG.CAMERA_WIDTH },
      height: { ideal: CONFIG.CAMERA_HEIGHT }
    }
  });

  el.video.srcObject = state.stream;
  await new Promise((resolve) => {
    if (el.video.readyState >= 1) return resolve();
    el.video.onloadedmetadata = () => resolve();
  });
  await el.video.play();

  // Mirror only the front camera (like a selfie mirror).
  el.stage.classList.toggle('is-mirrored',
    CONFIG.MIRROR_FRONT_CAMERA && state.facing === 'user');

  if (CONFIG.KEEP_SCREEN_AWAKE && 'wakeLock' in navigator) {
    try { state.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* optional */ }
  }
}

function stopCamera() {
  if (state.stream) {
    state.stream.getTracks().forEach((t) => t.stop());
    state.stream = null;
  }
  el.video.srcObject = null;
  if (state.wakeLock) { state.wakeLock.release().catch(() => {}); state.wakeLock = null; }
}


/* ==================================================================
   F. POSE DETECTION LOOP
   ================================================================== */
async function loadModel() {
  // Prefer the GPU (WebGL); fall back automatically if unavailable.
  try { await tf.setBackend('webgl'); } catch (e) { /* use default backend */ }
  await tf.ready();

  const modelType = CONFIG.MODEL_TYPE === 'thunder'
    ? poseDetection.movenet.modelType.SINGLEPOSE_THUNDER
    : poseDetection.movenet.modelType.SINGLEPOSE_LIGHTNING;

  state.detector = await poseDetection.createDetector(
    poseDetection.SupportedModels.MoveNet,
    { modelType }
  );
  state.skeletonPairs = poseDetection.util.getAdjacentPairs(poseDetection.SupportedModels.MoveNet);
}

async function detectLoop() {
  if (!state.running) return;

  if (el.video.readyState >= 2) {
    try {
      const poses = await state.detector.estimatePoses(el.video, { flipHorizontal: false });
      handlePose(poses && poses[0] ? poses[0] : null);
    } catch (e) {
      console.error('Detection error:', e);
    }
  }
  state.rafId = requestAnimationFrame(detectLoop);
}

function handlePose(pose) {
  if (!pose) {
    state.angleBuffer = [];
    state.poseDirection = 'neutral';
    updatePoseIndicator();
    drawSkeleton(null);
    if (state.counting) setStatus(CONFIG.TEXT.noBody);
    return;
  }

  const result = measureElbow(pose);
  if (!result) {
    state.poseDirection = 'neutral';
    updatePoseIndicator();
    drawSkeleton(pose);
    if (state.counting) setStatus(CONFIG.TEXT.noArm);
    debug('angle: --');
    return;
  }

  state.angleBuffer.push(result.angle);
  if (state.angleBuffer.length > CONFIG.SMOOTHING_FRAMES) state.angleBuffer.shift();
  const smooth = state.angleBuffer.reduce((sum, value) => sum + value, 0) / state.angleBuffer.length;
  updatePoseDirection(smooth);
  drawSkeleton(pose);
  debug('angle: ' + Math.round(smooth) + '\u00B0  |  stage: ' + state.stage + '  |  pose: ' + state.poseDirection);

  if (!state.counting) return;
  setStatus(CONFIG.TEXT.counting);
  updateReps(smooth);
}

function updatePoseDirection(angle) {
  if (angle <= CONFIG.DOWN_ANGLE) state.poseDirection = 'down';
  else if (angle >= CONFIG.UP_ANGLE) state.poseDirection = 'up';
  updatePoseIndicator();
}

function updatePoseIndicator() {
  if (!el.poseIndicator) return;
  const labels = {
    up: 'UP · ARMS EXTENDED',
    down: 'DOWN · BEND YOUR ARMS',
    neutral: 'READY · TRACKING'
  };
  el.poseIndicator.dataset.state = state.poseDirection;
  el.poseIndicator.textContent = labels[state.poseDirection] || labels.neutral;
}


/* ==================================================================
   G. PUSH-UP COUNTING LOGIC
   ================================================================== */

// Measures both elbows when visible. This supports front-facing and side
// placements while remaining usable when only one arm is clearly detected.
function measureElbow(pose) {
  const kp = {};
  pose.keypoints.forEach((p) => { kp[p.name] = p; });

  const sides = ['left', 'right'].map((side) => {
    const shoulder = kp[side + '_shoulder'];
    const elbow    = kp[side + '_elbow'];
    const wrist    = kp[side + '_wrist'];
    const hip      = kp[side + '_hip'];
    if (!shoulder || !elbow || !wrist) return null;

    const confidence = Math.min(shoulder.score, elbow.score, wrist.score);
    if (confidence < CONFIG.MIN_KEYPOINT_SCORE) return null;

    const angle = angleBetween(shoulder, elbow, wrist);
    if (angle === null) return null;

    return {
      angle,
      confidence,
      horizontal: isBodyHorizontal(shoulder, hip),
      side
    };
  }).filter(Boolean);

  if (!sides.length) return null;
  sides.sort((a, b) => b.confidence - a.confidence);

  // A frontal view often shows both arms with similar confidence. Combining
  // both sides makes the estimate less dependent on one partially hidden arm.
  // If their angles disagree strongly, trust the clearest arm instead.
  if (sides.length >= 2 && Math.abs(sides[0].angle - sides[1].angle) <= 60) {
    const firstWeight = Math.pow(sides[0].confidence, 2);
    const secondWeight = Math.pow(sides[1].confidence, 2);
    const totalWeight = firstWeight + secondWeight;
    return {
      angle: (sides[0].angle * firstWeight + sides[1].angle * secondWeight) / totalWeight,
      confidence: (sides[0].confidence + sides[1].confidence) / 2,
      horizontal: sides[0].horizontal || sides[1].horizontal,
      side: 'both'
    };
  }

  return sides[0];
}

// Body is "horizontal" when the line shoulder->hip is closer to flat than upright.
// If the hip is not visible we do not block counting.
function isBodyHorizontal(shoulder, hip) {
  if (!hip || hip.score < CONFIG.MIN_KEYPOINT_SCORE) return true;
  const dx = Math.abs(hip.x - shoulder.x);
  const dy = Math.abs(hip.y - shoulder.y);
  const tilt = Math.atan2(dy, dx) * 180 / Math.PI; // 0 = flat, 90 = standing
  return tilt <= CONFIG.MAX_BODY_TILT_DEG;
}

// The rep state machine:  up -> down -> up  = +1
function updateReps(angle) {
  if (angle < CONFIG.DOWN_ANGLE) {
    state.stage = 'down';
  } else if (angle > CONFIG.UP_ANGLE) {
    if (state.stage === 'down') {
      const now = performance.now();
      if (now - state.lastRepTime >= CONFIG.MIN_REP_MS) {
        state.lastRepTime = now;
        registerRep();
      }
    }
    state.stage = 'up';
  }
}

function registerRep() {
  state.count += 1;
  state.setCount += 1;
  updateCounterUI(true);
  beep(880, 90);
  vibrate(60);

  if (state.currentPlan) {
    const setTarget = PLANS[state.currentPlan].sets[state.planSetIndex];
    if (state.setCount >= setTarget) completeCurrentSet();
  } else if (state.count >= state.target) {
    goalReached();
  }
}

function completeCurrentSet() {
  const plan = PLANS[state.currentPlan];
  if (!plan) {
    goalReached();
    return;
  }

  if (state.planSetIndex >= plan.sets.length - 1) {
    goalReached();
    return;
  }

  state.counting = false;
  state.planSetIndex += 1;
  state.setCount = 0;
  state.stage = 'unknown';
  beginRest();
  updateCounterUI(false);
}

function clearRestTimer() {
  if (state.restTimer !== null) {
    clearInterval(state.restTimer);
    state.restTimer = null;
  }
}

function formatTime(seconds) {
  const safeSeconds = Math.max(0, Math.ceil(seconds));
  return '00:' + String(safeSeconds).padStart(2, '0');
}

function beginRest() {
  const plan = PLANS[state.currentPlan];
  if (!plan || !state.running) return;

  clearRestTimer();
  state.resting = true;
  state.counting = false;
  state.restDeadline = Date.now() + plan.restSeconds * 1000;
  el.restPanel.classList.remove('is-hidden');
  el.restNextSet.textContent = 'Next: Set ' + (state.planSetIndex + 1) + ' · ' + plan.sets[state.planSetIndex] + ' reps';
  el.restTimer.textContent = formatTime(plan.restSeconds);
  setStatus('Set complete. Rest before the next set.');

  const session = state.session;
  state.restTimer = window.setInterval(() => {
    if (session !== state.session || !state.resting) {
      clearRestTimer();
      return;
    }
    const remaining = Math.max(0, (state.restDeadline - Date.now()) / 1000);
    el.restTimer.textContent = formatTime(remaining);
    if (remaining <= 0) finishRest(session);
  }, 200);
}

function finishRest(session = state.session) {
  if (!state.resting || session !== state.session) return;
  clearRestTimer();
  state.resting = false;
  el.restPanel.classList.add('is-hidden');
  state.stage = 'unknown';
  state.angleBuffer = [];

  if (state.running) {
    state.counting = true;
    const plan = PLANS[state.currentPlan];
    setStatus('Set ' + (state.planSetIndex + 1) + ' of ' + plan.sets.length + ' · Go!');
  } else {
    state.counting = false;
    setStatus('Rest finished. Press Start when ready.');
  }
  updateCounterUI(false);
}

function goalReached() {
  if (state.goalCelebrated) return;
  state.goalCelebrated = true;
  state.counting = false;
  state.resting = false;
  clearRestTimer();
  if (el.restPanel) el.restPanel.classList.add('is-hidden');
  document.body.classList.add('is-goal-reached');
  setStatus(CONFIG.TEXT.goalReached);
  launchConfetti();
  beep(660, 500);
  vibrate([200, 100, 200, 100, 400]);
  if (CONFIG.STOP_AT_TARGET) state.counting = false;
}


/* ==================================================================
   H. DRAWING THE SKELETON (on the transparent canvas over the video)
   ================================================================== */

// The preview uses object-fit: contain so the complete camera image remains
// visible. Apply the same letterboxing to the pose coordinates.
function mapPoint(p) {
  const cw = el.canvas.clientWidth, ch = el.canvas.clientHeight;
  const vw = el.video.videoWidth, vh = el.video.videoHeight;
  if (!cw || !ch || !vw || !vh) return { x: 0, y: 0 };
  const scale = Math.min(cw / vw, ch / vh);
  return {
    x: p.x * scale + (cw - vw * scale) / 2,
    y: p.y * scale + (ch - vh * scale) / 2
  };
}

function fitCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = el.canvas.clientWidth, h = el.canvas.clientHeight;
  if (el.canvas.width !== Math.round(w * dpr) || el.canvas.height !== Math.round(h * dpr)) {
    el.canvas.width  = Math.round(w * dpr);
    el.canvas.height = Math.round(h * dpr);
  }
  el.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawSkeleton(pose) {
  fitCanvas();
  const width = el.canvas.clientWidth;
  const height = el.canvas.clientHeight;
  el.ctx.clearRect(0, 0, width, height);
  if (!pose) state.smoothedKeypoints = Object.create(null);
  if (!CONFIG.DRAW_SKELETON || !pose || !el.video.videoWidth) return;

  // Smooth joint movement independently to make the overlay steadier without
  // delaying the actual rep counter.
  const points = pose.keypoints.map((point) => {
    if (point.score < CONFIG.DRAW_MIN_KEYPOINT_SCORE) return point;
    const key = point.name || String(point.id);
    const previous = state.smoothedKeypoints[key];
    const smoothed = previous
      ? {
          x: previous.x + (point.x - previous.x) * CONFIG.POINT_SMOOTHING,
          y: previous.y + (point.y - previous.y) * CONFIG.POINT_SMOOTHING
        }
      : { x: point.x, y: point.y };
    state.smoothedKeypoints[key] = smoothed;
    return { ...point, x: smoothed.x, y: smoothed.y };
  });

  const ctx = el.ctx;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const poseColor = state.poseDirection === 'up' ? '#3ddc84'
    : state.poseDirection === 'down' ? '#ff4d5e' : '#f5bd4f';
  ctx.lineWidth = CONFIG.SKELETON_LINE_WIDTH + 1;
  ctx.strokeStyle = poseColor;
  ctx.shadowColor = poseColor;
  ctx.shadowBlur = 9;

  state.skeletonPairs.forEach(([i, j]) => {
    const a = points[i], b = points[j];
    if (!a || !b || a.score < CONFIG.DRAW_MIN_KEYPOINT_SCORE || b.score < CONFIG.DRAW_MIN_KEYPOINT_SCORE) return;
    const pa = mapPoint(a), pb = mapPoint(b);
    ctx.globalAlpha = clamp(Math.min(a.score, b.score) * 1.35, .22, .95);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  });

  ctx.shadowBlur = 5;
  points.forEach((point) => {
    if (!point || point.score < CONFIG.DRAW_MIN_KEYPOINT_SCORE) return;
    const mapped = mapPoint(point);
    const important = /shoulder|elbow|wrist|hip/.test(point.name || '');
    const radius = important ? 5 : 3.4;
    ctx.globalAlpha = clamp(point.score * 1.25, .35, 1);
    ctx.beginPath();
    ctx.arc(mapped.x, mapped.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = poseColor;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  });
  ctx.restore();
}


/* ==================================================================
   I. FINISH EFFECTS + SMALL PRESENTATION HELPERS
   ================================================================== */
function resizeConfettiCanvas() {
  if (!el.confetti || !el.confettiCtx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = window.innerWidth;
  const height = window.innerHeight;
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (el.confetti.width !== pixelWidth || el.confetti.height !== pixelHeight) {
    el.confetti.width = pixelWidth;
    el.confetti.height = pixelHeight;
  }
  el.confettiCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { width, height };
}

function launchConfetti() {
  if (!el.confettiCtx || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (state.confettiFrame) cancelAnimationFrame(state.confettiFrame);
  const dimensions = resizeConfettiCanvas();
  if (!dimensions) return;

  const colors = ['#3ddc84', '#ffd54a', '#58a6ff', '#ff6b8a', '#ffffff', '#b28dff'];
  const originX = dimensions.width * .5;
  const originY = Math.min(dimensions.height * .48, 420);
  const count = 165;
  state.confettiParticles = Array.from({ length: count }, () => {
    const angle = Math.random() * Math.PI * 2;
    const speed = 3 + Math.random() * 8;
    return {
      x: originX + (Math.random() - .5) * 34,
      y: originY + (Math.random() - .5) * 22,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2.5,
      gravity: .12 + Math.random() * .13,
      size: 4 + Math.random() * 7,
      rotation: Math.random() * Math.PI,
      spin: (Math.random() - .5) * .22,
      color: colors[Math.floor(Math.random() * colors.length)],
      age: 0,
      life: 105 + Math.random() * 45
    };
  });

  const ctx = el.confettiCtx;
  function animateConfetti() {
    const size = resizeConfettiCanvas();
    if (!size) return;
    ctx.clearRect(0, 0, size.width, size.height);
    const remaining = [];

    state.confettiParticles.forEach((particle) => {
      particle.age += 1;
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.vy += particle.gravity;
      particle.vx *= .994;
      particle.rotation += particle.spin;
      if (particle.age < particle.life && particle.y < size.height + 30) remaining.push(particle);

      const alpha = clamp(1 - particle.age / particle.life, 0, 1);
      ctx.save();
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rotation);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = particle.color;
      ctx.fillRect(-particle.size / 2, -particle.size * .32, particle.size, particle.size * .64);
      ctx.restore();
    });

    state.confettiParticles = remaining;
    if (remaining.length) {
      state.confettiFrame = requestAnimationFrame(animateConfetti);
    } else {
      state.confettiFrame = null;
      ctx.clearRect(0, 0, size.width, size.height);
    }
  }
  state.confettiFrame = requestAnimationFrame(animateConfetti);
}

/* ==================================================================
   J. UI UPDATES
   ================================================================== */
function updateCounterUI(animate) {
  el.count.textContent = state.count;
  el.target.textContent = state.target;
  const pct = clamp(state.count / state.target * 100, 0, 100);
  el.bar.style.width = pct + '%';
  const progress = el.bar.closest('.progress');
  if (progress) progress.setAttribute('aria-valuenow', String(Math.round(pct)));

  if (state.currentPlan) {
    const plan = PLANS[state.currentPlan];
    const setTarget = plan.sets[state.planSetIndex];
    el.setProgress.textContent = 'Set ' + (state.planSetIndex + 1) + ' of ' + plan.sets.length
      + ' · ' + state.setCount + ' / ' + setTarget + ' reps';
  } else {
    el.setProgress.textContent = 'Custom goal · ' + state.count + ' / ' + state.target + ' reps';
  }

  if (animate) {
    el.count.classList.remove('bump');
    void el.count.offsetWidth;
    el.count.classList.add('bump');
  }
}

function updatePlanUI() {
  el.planButtons.forEach((button) => {
    const selected = button.dataset.plan === state.currentPlan;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  if (state.currentPlan) {
    const plan = PLANS[state.currentPlan];
    const total = plan.sets.reduce((sum, reps) => sum + reps, 0);
    el.planSummary.textContent = plan.name + ' · ' + plan.sets.length + ' sets · ' + plan.restSeconds + ' sec rest';
    el.planDescription.textContent = plan.description + ' Total: ' + total + ' reps.';
    document.body.dataset.plan = state.currentPlan;
  } else {
    el.planSummary.textContent = 'Custom goal';
    el.planDescription.textContent = 'One continuous set · ' + state.target + ' total reps.';
    document.body.dataset.plan = 'custom';
  }
}

function setStatus(text)  { if (el.status.textContent !== text) el.status.textContent = text; }
function debug(text)      { if (CONFIG.SHOW_DEBUG) el.debug.textContent = text; }

function showMessage(text, isCountdown) {
  el.message.textContent = text;
  el.message.classList.toggle('is-countdown', !!isCountdown);
  el.message.classList.remove('is-hidden');
}
function hideMessage() {
  el.message.classList.add('is-hidden');
  el.message.classList.remove('is-countdown');
}

/* ==================================================================
   K. BUTTONS
   ================================================================== */
async function onStartStop() {
  if (state.running) {
    stopSession();
    setStatus(CONFIG.TEXT.stopped);
    return;
  }

  if (state.count >= state.target) {
    setStatus('Workout complete. Press Reset workout to start again.');
    return;
  }

  const session = ++state.session;
  el.start.disabled = true;
  showMessage(CONFIG.TEXT.openingCamera);

  if (!state.audioCtx && (window.AudioContext || window.webkitAudioContext)) {
    state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (state.audioCtx && state.audioCtx.state === 'suspended') state.audioCtx.resume();

  try {
    await startCamera();
  } catch (err) {
    showMessage(CONFIG.TEXT.cameraError + (err && err.message ? err.message : err));
    el.start.disabled = false;
    return;
  }

  state.running = true;
  el.start.textContent = 'Stop';
  el.start.disabled = false;
  state.stage = 'unknown';
  state.poseDirection = 'neutral';
  state.angleBuffer = [];
  updatePoseIndicator();
  detectLoop();

  setStatus(CONFIG.TEXT.getReady);
  for (let i = CONFIG.START_DELAY_SECONDS; i > 0; i--) {
    showMessage(String(i), true);
    beep(520, 80);
    await sleep(1000);
    if (session !== state.session) return;
  }
  hideMessage();

  if (state.count < state.target && !state.resting) {
    state.counting = true;
    setStatus(state.currentPlan
      ? 'Set ' + (state.planSetIndex + 1) + ' of ' + PLANS[state.currentPlan].sets.length + ' · Go!'
      : CONFIG.TEXT.counting);
  }
}

function stopSession() {
  state.session++;
  state.running = false;
  state.counting = false;
  state.resting = false;
  clearRestTimer();
  if (el.restPanel) el.restPanel.classList.add('is-hidden');
  cancelAnimationFrame(state.rafId);
  stopCamera();
  if (el.ctx) el.ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
  state.poseDirection = 'neutral';
  updatePoseIndicator();
  el.start.textContent = 'Start';
  showMessage('Camera off');
}

function onReset() {
  clearRestTimer();
  state.resting = false;
  if (el.restPanel) el.restPanel.classList.add('is-hidden');
  state.count = 0;
  state.setCount = 0;
  state.planSetIndex = 0;
  state.stage = 'unknown';
  state.poseDirection = 'neutral';
  state.angleBuffer = [];
  state.lastRepTime = 0;
  state.goalCelebrated = false;
  state.smoothedKeypoints = Object.create(null);
  document.body.classList.remove('is-goal-reached');
  updatePoseIndicator();
  updateCounterUI(false);

  if (state.running && !el.message.classList.contains('is-countdown')) {
    state.counting = true;
    setStatus(state.currentPlan ? 'Set 1 of ' + PLANS[state.currentPlan].sets.length + ' · Go!' : CONFIG.TEXT.counting);
  } else {
    state.counting = false;
    setStatus('Progress reset. Press Start when ready.');
  }
}

async function onSwitchCamera() {
  state.facing = state.facing === 'user' ? 'environment' : 'user';
  if (state.running) {
    try { await startCamera(); } catch (err) {
      showMessage(CONFIG.TEXT.cameraError + (err && err.message ? err.message : err));
    }
  }
}

function onChangeTarget() {
  const newTarget = askForTarget();
  if (newTarget === null) return;
  stopSession();
  state.currentPlan = null;
  state.target = newTarget;
  state.count = 0;
  state.setCount = 0;
  state.planSetIndex = 0;
  state.stage = 'unknown';
  state.poseDirection = 'neutral';
  state.angleBuffer = [];
  state.lastRepTime = 0;
  state.goalCelebrated = false;
  document.body.classList.remove('is-goal-reached');
  updatePlanUI();
  updatePoseIndicator();
  updateCounterUI(false);
  setStatus('Custom goal selected. Press Start when ready.');
  showMessage('Custom goal selected');
}

function onSelectPlan(event) {
  const planKey = event.currentTarget.dataset.plan;
  if (!PLANS[planKey]) return;
  if (state.running) stopSession();
  clearRestTimer();
  state.resting = false;
  el.restPanel.classList.add('is-hidden');
  state.currentPlan = planKey;
  state.target = PLANS[planKey].sets.reduce((sum, reps) => sum + reps, 0);
  state.count = 0;
  state.setCount = 0;
  state.planSetIndex = 0;
  state.stage = 'unknown';
  state.poseDirection = 'neutral';
  state.angleBuffer = [];
  state.lastRepTime = 0;
  state.goalCelebrated = false;
  document.body.classList.remove('is-goal-reached');
  updatePlanUI();
  updatePoseIndicator();
  updateCounterUI(false);
  setStatus(PLANS[planKey].name + ' plan selected. Press Start when ready.');
  showMessage(PLANS[planKey].name + ' plan selected');
}


/* ==================================================================
   L. START-UP  (runs when the page is ready)
   ================================================================== */
async function init() {
  findElements();
  updateCounterUI(false);
  showMessage(CONFIG.TEXT.loadingModel);
  setStatus(CONFIG.TEXT.loadingModel);

  el.start.addEventListener('click', onStartStop);
  el.reset.addEventListener('click', onReset);
  el.switchCam.addEventListener('click', onSwitchCamera);
  el.change.addEventListener('click', onChangeTarget);
  el.skipRest.addEventListener('click', () => finishRest(state.session));
  el.planButtons.forEach((button) => button.addEventListener('click', onSelectPlan));
  updatePlanUI();
  updatePoseIndicator();

  try {
    await loadModel();
  } catch (err) {
    console.error(err);
    showMessage(CONFIG.TEXT.modelError);
    setStatus(CONFIG.TEXT.modelError);
    return;
  }

  showMessage(CONFIG.TEXT.modelReady);
  setStatus(CONFIG.TEXT.modelReady);
  el.start.disabled = false;
}

// The AI libraries are loaded immediately before this file, and all page
// elements are parsed before DOMContentLoaded fires.
document.addEventListener('DOMContentLoaded', init);




