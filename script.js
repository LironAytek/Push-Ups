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

const CONFIG = {
  /* ---- Custom goal ---- */
  PROMPT_TEXT:    'How many push-ups is your custom goal?',
  DEFAULT_TARGET: 20,
  MAX_TARGET:     500,

  /* ---- Counting sensitivity ---- */
  // Elbow angle in degrees: 180 = arm fully straight, ~90 = bent at a right angle.
  DOWN_ANGLE: 100,        // elbow must bend BELOW this to count as "down".
                          // Raise slightly for shallow reps; lower for deeper reps.
  UP_ANGLE:   160,        // elbow must straighten ABOVE this to count as "up".
  MIN_REP_MS: 250,        // ignore "reps" faster than this (blocks double counts), lower for faster count.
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
const STATE = {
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

// Elements are looked up once the page is ready (see section L).
const ELEMENTS = {};
function findElements() {
  ELEMENTS.stage = document.getElementById('js-stage');
  ELEMENTS.video = document.getElementById('js-video');
  ELEMENTS.canvas = document.getElementById('js-overlay');
  ELEMENTS.ctx = ELEMENTS.canvas.getContext('2d');
  ELEMENTS.message = document.getElementById('js-message');
  ELEMENTS.poseIndicator = document.getElementById('js-pose-indicator');
  ELEMENTS.count = document.getElementById('js-count');
  ELEMENTS.target = document.getElementById('js-target');
  ELEMENTS.bar = document.getElementById('js-progress-bar');
  ELEMENTS.setProgress = document.getElementById('js-set-progress');
  ELEMENTS.status = document.getElementById('js-status');
  ELEMENTS.debug = document.getElementById('js-debug');
  ELEMENTS.start = document.getElementById('js-start');
  ELEMENTS.reset = document.getElementById('js-reset');
  ELEMENTS.switchCam = document.getElementById('js-switch-camera');
  ELEMENTS.change = document.getElementById('js-change-target');
  ELEMENTS.planSummary = document.getElementById('js-plan-summary');
  ELEMENTS.planDescription = document.getElementById('js-plan-description');
  ELEMENTS.planButtons = Array.from(document.querySelectorAll('[data-plan]'));
  ELEMENTS.restPanel = document.getElementById('js-rest-panel');
  ELEMENTS.restNextSet = document.getElementById('js-rest-next-set');
  ELEMENTS.restTimer = document.getElementById('js-rest-timer');
  ELEMENTS.skipRest = document.getElementById('js-skip-rest');
  ELEMENTS.confetti = document.getElementById('js-confetti');
  ELEMENTS.confettiCtx = ELEMENTS.confetti ? ELEMENTS.confetti.getContext('2d') : null;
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
  if (!CONFIG.BEEP_ON_REP || !STATE.audioCtx) return;
  try {
    const osc = STATE.audioCtx.createOscillator();
    const gain = STATE.audioCtx.createGain();
    osc.frequency.value = frequency;
    gain.gain.value = 0.15;
    osc.connect(gain);
    gain.connect(STATE.audioCtx.destination);
    osc.start();
    osc.stop(STATE.audioCtx.currentTime + durationMs / 1000);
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

  STATE.stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: STATE.facing,
      width:  { ideal: CONFIG.CAMERA_WIDTH },
      height: { ideal: CONFIG.CAMERA_HEIGHT }
    }
  });

  ELEMENTS.video.srcObject = STATE.stream;
  await new Promise((resolve) => {
    if (ELEMENTS.video.readyState >= 1) return resolve();
    ELEMENTS.video.onloadedmetadata = () => resolve();
  });
  await ELEMENTS.video.play();

  // Mirror only the front camera (like a selfie mirror).
  ELEMENTS.stage.classList.toggle('is-mirrored',
    CONFIG.MIRROR_FRONT_CAMERA && STATE.facing === 'user');

  if (CONFIG.KEEP_SCREEN_AWAKE && 'wakeLock' in navigator) {
    try { STATE.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* optional */ }
  }
}

function stopCamera() {
  if (STATE.stream) {
    STATE.stream.getTracks().forEach((t) => t.stop());
    STATE.stream = null;
  }
  ELEMENTS.video.srcObject = null;
  if (STATE.wakeLock) { STATE.wakeLock.release().catch(() => {}); STATE.wakeLock = null; }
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

  STATE.detector = await poseDetection.createDetector(
    poseDetection.SupportedModels.MoveNet,
    { modelType }
  );
  STATE.skeletonPairs = poseDetection.util.getAdjacentPairs(poseDetection.SupportedModels.MoveNet);
}

async function detectLoop() {
  if (!STATE.running) return;

  if (ELEMENTS.video.readyState >= 2) {
    try {
      const poses = await STATE.detector.estimatePoses(ELEMENTS.video, { flipHorizontal: false });
      handlePose(poses && poses[0] ? poses[0] : null);
    } catch (e) {
      console.error('Detection error:', e);
    }
  }
  STATE.rafId = requestAnimationFrame(detectLoop);
}

function handlePose(pose) {
  if (!pose) {
    STATE.angleBuffer = [];
    STATE.poseDirection = 'neutral';
    updatePoseIndicator();
    drawSkeleton(null);
    if (STATE.counting) setStatus(CONFIG.TEXT.noBody);
    return;
  }

  const result = measureElbow(pose);
  if (!result) {
    STATE.poseDirection = 'neutral';
    updatePoseIndicator();
    drawSkeleton(pose);
    if (STATE.counting) setStatus(CONFIG.TEXT.noArm);
    debug('angle: --');
    return;
  }

  STATE.angleBuffer.push(result.angle);
  if (STATE.angleBuffer.length > CONFIG.SMOOTHING_FRAMES) STATE.angleBuffer.shift();
  const smooth = STATE.angleBuffer.reduce((sum, value) => sum + value, 0) / STATE.angleBuffer.length;
  updatePoseDirection(smooth);
  drawSkeleton(pose);
  debug('angle: ' + Math.round(smooth) + '\u00B0  |  stage: ' + STATE.stage + '  |  pose: ' + STATE.poseDirection);

  if (!STATE.counting) return;
  setStatus(CONFIG.TEXT.counting);
  updateReps(smooth);
}

function updatePoseDirection(angle) {
  if (angle <= CONFIG.DOWN_ANGLE) STATE.poseDirection = 'down';
  else if (angle >= CONFIG.UP_ANGLE) STATE.poseDirection = 'up';
  updatePoseIndicator();
}

function updatePoseIndicator() {
  if (!ELEMENTS.poseIndicator) return;
  const labels = {
    up: 'UP · ARMS EXTENDED',
    down: 'DOWN · BEND YOUR ARMS',
    neutral: 'READY · TRACKING'
  };
  ELEMENTS.poseIndicator.dataset.state = STATE.poseDirection;
  ELEMENTS.poseIndicator.textContent = labels[STATE.poseDirection] || labels.neutral;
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

// The rep STATE machine:  up -> down -> up  = +1
function updateReps(angle) {
  if (angle < CONFIG.DOWN_ANGLE) {
    STATE.stage = 'down';
  } else if (angle > CONFIG.UP_ANGLE) {
    if (STATE.stage === 'down') {
      const now = performance.now();
      if (now - STATE.lastRepTime >= CONFIG.MIN_REP_MS) {
        STATE.lastRepTime = now;
        registerRep();
      }
    }
    STATE.stage = 'up';
  }
}

function registerRep() {
  STATE.count += 1;
  STATE.setCount += 1;
  updateCounterUI(true);
  beep(880, 90);
  vibrate(60);

  if (STATE.currentPlan) {
    const setTarget = PLANS[STATE.currentPlan].sets[STATE.planSetIndex];
    if (STATE.setCount >= setTarget) completeCurrentSet();
  } else if (STATE.count >= STATE.target) {
    goalReached();
  }
}

function completeCurrentSet() {
  const plan = PLANS[STATE.currentPlan];
  if (!plan) {
    goalReached();
    return;
  }

  if (STATE.planSetIndex >= plan.sets.length - 1) {
    goalReached();
    return;
  }

  STATE.counting = false;
  STATE.planSetIndex += 1;
  STATE.setCount = 0;
  STATE.stage = 'unknown';
  beginRest();
  updateCounterUI(false);
}

function clearRestTimer() {
  if (STATE.restTimer !== null) {
    clearInterval(STATE.restTimer);
    STATE.restTimer = null;
  }
}

function formatTime(seconds) {
  const safeSeconds = Math.max(0, Math.ceil(seconds));
  return '00:' + String(safeSeconds).padStart(2, '0');
}

function beginRest() {
  const plan = PLANS[STATE.currentPlan];
  if (!plan || !STATE.running) return;

  clearRestTimer();
  STATE.resting = true;
  STATE.counting = false;
  STATE.restDeadline = Date.now() + plan.restSeconds * 1000;
  ELEMENTS.restPanel.classList.remove('is-hidden');
  ELEMENTS.restNextSet.textContent = 'Next: Set ' + (STATE.planSetIndex + 1) + ' · ' + plan.sets[STATE.planSetIndex] + ' reps';
  ELEMENTS.restTimer.textContent = formatTime(plan.restSeconds);
  setStatus('Set complete. Rest before the next set.');

  const session = STATE.session;
  STATE.restTimer = window.setInterval(() => {
    if (session !== STATE.session || !STATE.resting) {
      clearRestTimer();
      return;
    }
    const remaining = Math.max(0, (STATE.restDeadline - Date.now()) / 1000);
    ELEMENTS.restTimer.textContent = formatTime(remaining);
    if (remaining <= 0) finishRest(session);
  }, 200);
}

function finishRest(session = STATE.session) {
  if (!STATE.resting || session !== STATE.session) return;
  clearRestTimer();
  STATE.resting = false;
  ELEMENTS.restPanel.classList.add('is-hidden');
  STATE.stage = 'unknown';
  STATE.angleBuffer = [];

  if (STATE.running) {
    STATE.counting = true;
    const plan = PLANS[STATE.currentPlan];
    setStatus('Set ' + (STATE.planSetIndex + 1) + ' of ' + plan.sets.length + ' · Go!');
  } else {
    STATE.counting = false;
    setStatus('Rest finished. Press Start when ready.');
  }
  updateCounterUI(false);
}

function goalReached() {
  if (STATE.goalCelebrated) return;
  STATE.goalCelebrated = true;
  STATE.counting = false;
  STATE.resting = false;
  clearRestTimer();
  if (ELEMENTS.restPanel) ELEMENTS.restPanel.classList.add('is-hidden');
  document.body.classList.add('is-goal-reached');
  setStatus(CONFIG.TEXT.goalReached);
  launchConfetti();
  beep(660, 500);
  vibrate([200, 100, 200, 100, 400]);
  if (CONFIG.STOP_AT_TARGET) STATE.counting = false;
}


/* ==================================================================
   H. DRAWING THE SKELETON (on the transparent canvas over the video)
   ================================================================== */

// The preview uses object-fit: contain so the complete camera image remains
// visible. Apply the same letterboxing to the pose coordinates.
function mapPoint(p) {
  const cw = ELEMENTS.canvas.clientWidth, ch = ELEMENTS.canvas.clientHeight;
  const vw = ELEMENTS.video.videoWidth, vh = ELEMENTS.video.videoHeight;
  if (!cw || !ch || !vw || !vh) return { x: 0, y: 0 };
  const scale = Math.min(cw / vw, ch / vh);
  return {
    x: p.x * scale + (cw - vw * scale) / 2,
    y: p.y * scale + (ch - vh * scale) / 2
  };
}

function fitCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = ELEMENTS.canvas.clientWidth, h = ELEMENTS.canvas.clientHeight;
  if (ELEMENTS.canvas.width !== Math.round(w * dpr) || ELEMENTS.canvas.height !== Math.round(h * dpr)) {
    ELEMENTS.canvas.width  = Math.round(w * dpr);
    ELEMENTS.canvas.height = Math.round(h * dpr);
  }
  ELEMENTS.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawSkeleton(pose) {
  fitCanvas();
  const width = ELEMENTS.canvas.clientWidth;
  const height = ELEMENTS.canvas.clientHeight;
  ELEMENTS.ctx.clearRect(0, 0, width, height);
  if (!pose) STATE.smoothedKeypoints = Object.create(null);
  if (!CONFIG.DRAW_SKELETON || !pose || !ELEMENTS.video.videoWidth) return;

  // Smooth joint movement independently to make the overlay steadier without
  // delaying the actual rep counter.
  const points = pose.keypoints.map((point) => {
    if (point.score < CONFIG.DRAW_MIN_KEYPOINT_SCORE) return point;
    const key = point.name || String(point.id);
    const previous = STATE.smoothedKeypoints[key];
    const smoothed = previous
      ? {
          x: previous.x + (point.x - previous.x) * CONFIG.POINT_SMOOTHING,
          y: previous.y + (point.y - previous.y) * CONFIG.POINT_SMOOTHING
        }
      : { x: point.x, y: point.y };
    STATE.smoothedKeypoints[key] = smoothed;
    return { ...point, x: smoothed.x, y: smoothed.y };
  });

  const ctx = ELEMENTS.ctx;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const poseColor = STATE.poseDirection === 'up' ? '#3ddc84'
    : STATE.poseDirection === 'down' ? '#ff4d5e' : '#f5bd4f';
  ctx.lineWidth = CONFIG.SKELETON_LINE_WIDTH + 1;
  ctx.strokeStyle = poseColor;
  ctx.shadowColor = poseColor;
  ctx.shadowBlur = 9;

  STATE.skeletonPairs.forEach(([i, j]) => {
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
  if (!ELEMENTS.confetti || !ELEMENTS.confettiCtx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = window.innerWidth;
  const height = window.innerHeight;
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (ELEMENTS.confetti.width !== pixelWidth || ELEMENTS.confetti.height !== pixelHeight) {
    ELEMENTS.confetti.width = pixelWidth;
    ELEMENTS.confetti.height = pixelHeight;
  }
  ELEMENTS.confettiCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { width, height };
}

function launchConfetti() {
  if (!ELEMENTS.confettiCtx || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (STATE.confettiFrame) cancelAnimationFrame(STATE.confettiFrame);
  const dimensions = resizeConfettiCanvas();
  if (!dimensions) return;

  const colors = ['#3ddc84', '#ffd54a', '#58a6ff', '#ff6b8a', '#ffffff', '#b28dff'];
  const originX = dimensions.width * .5;
  const originY = Math.min(dimensions.height * .48, 420);
  const count = 165;
  STATE.confettiParticles = Array.from({ length: count }, () => {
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

  const ctx = ELEMENTS.confettiCtx;
  function animateConfetti() {
    const size = resizeConfettiCanvas();
    if (!size) return;
    ctx.clearRect(0, 0, size.width, size.height);
    const remaining = [];

    STATE.confettiParticles.forEach((particle) => {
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

    STATE.confettiParticles = remaining;
    if (remaining.length) {
      STATE.confettiFrame = requestAnimationFrame(animateConfetti);
    } else {
      STATE.confettiFrame = null;
      ctx.clearRect(0, 0, size.width, size.height);
    }
  }
  STATE.confettiFrame = requestAnimationFrame(animateConfetti);
}

/* ==================================================================
   J. UI UPDATES
   ================================================================== */
function updateCounterUI(animate) {
  ELEMENTS.count.textContent = STATE.count;
  ELEMENTS.target.textContent = STATE.target;
  const pct = clamp(STATE.count / STATE.target * 100, 0, 100);
  ELEMENTS.bar.style.width = pct + '%';
  const progress = ELEMENTS.bar.closest('.progress');
  if (progress) progress.setAttribute('aria-valuenow', String(Math.round(pct)));

  if (STATE.currentPlan) {
    const plan = PLANS[STATE.currentPlan];
    const setTarget = plan.sets[STATE.planSetIndex];
    ELEMENTS.setProgress.textContent = 'Set ' + (STATE.planSetIndex + 1) + ' of ' + plan.sets.length
      + ' · ' + STATE.setCount + ' / ' + setTarget + ' reps';
  } else {
    ELEMENTS.setProgress.textContent = 'Custom goal · ' + STATE.count + ' / ' + STATE.target + ' reps';
  }

  if (animate) {
    ELEMENTS.count.classList.remove('bump');
    void ELEMENTS.count.offsetWidth;
    ELEMENTS.count.classList.add('bump');
  }
}

function updatePlanUI() {
  ELEMENTS.planButtons.forEach((button) => {
    const selected = button.dataset.plan === STATE.currentPlan;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  if (STATE.currentPlan) {
    const plan = PLANS[STATE.currentPlan];
    const total = plan.sets.reduce((sum, reps) => sum + reps, 0);
    ELEMENTS.planSummary.textContent = plan.name + ' · ' + plan.sets.length + ' sets · ' + plan.restSeconds + ' sec rest';
    ELEMENTS.planDescription.textContent = plan.description + ' Total: ' + total + ' reps.';
    document.body.dataset.plan = STATE.currentPlan;
  } else {
    ELEMENTS.planSummary.textContent = 'Custom goal';
    ELEMENTS.planDescription.textContent = 'One continuous set · ' + STATE.target + ' total reps.';
    document.body.dataset.plan = 'custom';
  }
}

function setStatus(text)  { if (ELEMENTS.status.textContent !== text) ELEMENTS.status.textContent = text; }
function debug(text)      { if (CONFIG.SHOW_DEBUG) ELEMENTS.debug.textContent = text; }

function showMessage(text, isCountdown) {
  ELEMENTS.message.textContent = text;
  ELEMENTS.message.classList.toggle('is-countdown', !!isCountdown);
  ELEMENTS.message.classList.remove('is-hidden');
}
function hideMessage() {
  ELEMENTS.message.classList.add('is-hidden');
  ELEMENTS.message.classList.remove('is-countdown');
}

/* ==================================================================
   K. BUTTONS
   ================================================================== */
async function onStartStop() {
  if (STATE.running) {
    stopSession();
    setStatus(CONFIG.TEXT.stopped);
    return;
  }

  if (STATE.count >= STATE.target) {
    setStatus('Workout complete. Press Reset workout to start again.');
    return;
  }

  const session = ++STATE.session;
  ELEMENTS.start.disabled = true;
  showMessage(CONFIG.TEXT.openingCamera);

  if (!STATE.audioCtx && (window.AudioContext || window.webkitAudioContext)) {
    STATE.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (STATE.audioCtx && STATE.audioCtx.state === 'suspended') STATE.audioCtx.resume();

  try {
    await startCamera();
  } catch (err) {
    showMessage(CONFIG.TEXT.cameraError + (err && err.message ? err.message : err));
    ELEMENTS.start.disabled = false;
    return;
  }

  STATE.running = true;
  ELEMENTS.start.textContent = 'Stop';
  ELEMENTS.start.disabled = false;
  STATE.stage = 'unknown';
  STATE.poseDirection = 'neutral';
  STATE.angleBuffer = [];
  updatePoseIndicator();
  detectLoop();

  setStatus(CONFIG.TEXT.getReady);
  for (let i = CONFIG.START_DELAY_SECONDS; i > 0; i--) {
    showMessage(String(i), true);
    beep(520, 80);
    await sleep(1000);
    if (session !== STATE.session) return;
  }
  hideMessage();

  if (STATE.count < STATE.target && !STATE.resting) {
    STATE.counting = true;
    setStatus(STATE.currentPlan
      ? 'Set ' + (STATE.planSetIndex + 1) + ' of ' + PLANS[STATE.currentPlan].sets.length + ' · Go!'
      : CONFIG.TEXT.counting);
  }
}

function stopSession() {
  STATE.session++;
  STATE.running = false;
  STATE.counting = false;
  STATE.resting = false;
  clearRestTimer();
  if (ELEMENTS.restPanel) ELEMENTS.restPanel.classList.add('is-hidden');
  cancelAnimationFrame(STATE.rafId);
  stopCamera();
  if (ELEMENTS.ctx) ELEMENTS.ctx.clearRect(0, 0, ELEMENTS.canvas.width, ELEMENTS.canvas.height);
  STATE.poseDirection = 'neutral';
  updatePoseIndicator();
  ELEMENTS.start.textContent = 'Start';
  showMessage('Camera off');
}

function onReset() {
  clearRestTimer();
  STATE.resting = false;
  if (ELEMENTS.restPanel) ELEMENTS.restPanel.classList.add('is-hidden');
  STATE.count = 0;
  STATE.setCount = 0;
  STATE.planSetIndex = 0;
  STATE.stage = 'unknown';
  STATE.poseDirection = 'neutral';
  STATE.angleBuffer = [];
  STATE.lastRepTime = 0;
  STATE.goalCelebrated = false;
  STATE.smoothedKeypoints = Object.create(null);
  document.body.classList.remove('is-goal-reached');
  updatePoseIndicator();
  updateCounterUI(false);

  if (STATE.running && !ELEMENTS.message.classList.contains('is-countdown')) {
    STATE.counting = true;
    setStatus(STATE.currentPlan ? 'Set 1 of ' + PLANS[STATE.currentPlan].sets.length + ' · Go!' : CONFIG.TEXT.counting);
  } else {
    STATE.counting = false;
    setStatus('Progress reset. Press Start when ready.');
  }
}

async function onSwitchCamera() {
  STATE.facing = STATE.facing === 'user' ? 'environment' : 'user';
  if (STATE.running) {
    try { await startCamera(); } catch (err) {
      showMessage(CONFIG.TEXT.cameraError + (err && err.message ? err.message : err));
    }
  }
}

function onChangeTarget() {
  const newTarget = askForTarget();
  if (newTarget === null) return;
  stopSession();
  STATE.currentPlan = null;
  STATE.target = newTarget;
  STATE.count = 0;
  STATE.setCount = 0;
  STATE.planSetIndex = 0;
  STATE.stage = 'unknown';
  STATE.poseDirection = 'neutral';
  STATE.angleBuffer = [];
  STATE.lastRepTime = 0;
  STATE.goalCelebrated = false;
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
  if (STATE.running) stopSession();
  clearRestTimer();
  STATE.resting = false;
  ELEMENTS.restPanel.classList.add('is-hidden');
  STATE.currentPlan = planKey;
  STATE.target = PLANS[planKey].sets.reduce((sum, reps) => sum + reps, 0);
  STATE.count = 0;
  STATE.setCount = 0;
  STATE.planSetIndex = 0;
  STATE.stage = 'unknown';
  STATE.poseDirection = 'neutral';
  STATE.angleBuffer = [];
  STATE.lastRepTime = 0;
  STATE.goalCelebrated = false;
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

  ELEMENTS.start.addEventListener('click', onStartStop);
  ELEMENTS.reset.addEventListener('click', onReset);
  ELEMENTS.switchCam.addEventListener('click', onSwitchCamera);
  ELEMENTS.change.addEventListener('click', onChangeTarget);
  ELEMENTS.skipRest.addEventListener('click', () => finishRest(STATE.session));
  ELEMENTS.planButtons.forEach((button) => button.addEventListener('click', onSelectPlan));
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
  ELEMENTS.start.disabled = false;
}

// The AI libraries are loaded immediately before this file, and all page
// elements are parsed before DOMContentLoaded fires.
document.addEventListener('DOMContentLoaded', init);




