import "./style.css";
import {
  FilesetResolver,
  FaceLandmarker,
  PoseLandmarker,
  HandLandmarker
} from "@mediapipe/tasks-vision";

const isObsMode = document.body.classList.contains("obs-mode");
const root = document.querySelector("#root");

if (isObsMode) {
  // OBS overlay: avatar only, transparent page, no chrome UI.
  // Permission button only when cam/mic are blocked or not yet granted.
  root.innerHTML = `
    <div class="obs-stage" id="stage">
      <video id="video" playsinline muted></video>
      <canvas id="avatar"></canvas>
      <video id="obsCamPreview" class="obs-cam-preview" playsinline muted autoplay></video>
      <div class="obs-perm" id="obsPerm">
        <p class="obs-error" id="obsError" hidden></p>
        <button type="button" class="obs-perm-btn" id="obsPermBtn" hidden>
          Permitir câmera e microfone
        </button>
        <pre class="obs-debug" id="obsDebug" hidden></pre>
      </div>
    </div>
  `;
} else {
  root.innerHTML = `
    <main class="app">
      <header class="topbar">
        <div>
          <p class="eyebrow">WEBCAM · EXPERIMENTO 01</p>
          <h1>Avatar de palito</h1>
          <p class="subtitle">Seu movimento, traduzido em um personagem minimalista.</p>
        </div>
        <div class="actions">
          <button id="startBtn" class="primary">Iniciar câmera</button>
          <button id="stopBtn" class="secondary" disabled>Parar</button>
        </div>
      </header>

      <section class="stage-wrap">
        <div class="stage" id="stage">
          <video id="video" playsinline muted></video>
          <canvas id="avatar"></canvas>
          <div class="empty-state" id="emptyState">
            <div class="empty-icon">◉</div>
            <strong>Seu avatar aparecerá aqui</strong>
            <span>O fundo é transparente — apenas o personagem será desenhado.</span>
          </div>
          <div class="status"><i id="statusDot"></i><span id="statusText">Câmera desligada</span></div>
        </div>
        <aside class="side-panel">
          <h2>Controles</h2>
          <label class="toggle-row">
            <span>Espelhar imagem</span>
            <input id="mirrorToggle" type="checkbox" checked />
          </label>
          <label class="toggle-row">
            <span>Mostrar pontos de rastreamento</span>
            <input id="debugToggle" type="checkbox" />
          </label>
          <label class="range-row">
            <span>Suavização <b id="smoothValue">0.72</b></span>
            <input id="smoothRange" type="range" min="0.15" max="0.95" step="0.01" value="0.72" />
          </label>
          <div class="readout">
            <span>FACE</span><b id="faceState">Aguardando</b>
            <span>CORPO</span><b id="poseState">Aguardando</b>
            <span>MÃOS</span><b id="handState">Aguardando</b>
          </div>
          <p class="hint">Dica: fique de frente para a câmera, com ombros, braços e mãos visíveis. Fale para o lip-sync por áudio; em silêncio a boca segue o rosto.</p>
          <p class="hint">OBS: use <code>/obs.html</code> (só avatar, fundo transparente, auto-start).</p>
        </aside>
      </section>
      <footer>Processamento local no navegador · MediaPipe Tasks Vision · Nenhum vídeo é enviado a um servidor.</footer>
    </main>
  `;
}

const video = document.querySelector("#video");
const obsCamPreview = document.querySelector("#obsCamPreview");
const canvas = document.querySelector("#avatar");
// Explicit alpha so clearRect leaves a transparent bitmap for OBS Browser Source.
const ctx = canvas.getContext("2d", { alpha: true });
const startBtn = document.querySelector("#startBtn");
const stopBtn = document.querySelector("#stopBtn");
const statusText = document.querySelector("#statusText");
const statusDot = document.querySelector("#statusDot");
const emptyState = document.querySelector("#emptyState");
const mirrorToggle = document.querySelector("#mirrorToggle");
const debugToggle = document.querySelector("#debugToggle");
const smoothRange = document.querySelector("#smoothRange");
const smoothValue = document.querySelector("#smoothValue");
const faceState = document.querySelector("#faceState");
const poseState = document.querySelector("#poseState");
const handState = document.querySelector("#handState");
const obsError = document.querySelector("#obsError");
const obsPermBtn = document.querySelector("#obsPermBtn");
const obsDebug = document.querySelector("#obsDebug");

// OBS has no mirror toggle — default ON so motion matches a selfie/webcam feel.
const mirrorEnabled = () => (isObsMode ? true : Boolean(mirrorToggle?.checked));
const debugEnabled = () => (isObsMode ? false : Boolean(debugToggle?.checked));
const setStatus = (text) => {
  if (statusText) statusText.textContent = text;
};
const setReadout = (el, text) => {
  if (el) el.textContent = text;
};

const OBS_CEF_HINT =
  "OBS Browser Source não mostra o prompt nativo. Feche o OBS e abra com as flags: --enable-media-stream --use-fake-ui-for-media-stream (atalho do OBS → Propriedades → Destino).";

function setObsDebug(line) {
  if (!isObsMode || !obsDebug) return;
  const ts = new Date().toLocaleTimeString();
  obsDebug.hidden = false;
  const prev = obsDebug.textContent ? `${obsDebug.textContent}\n` : "";
  obsDebug.textContent = `${prev}[${ts}] ${line}`.trim().split("\n").slice(-12).join("\n");
  console.log(`[OBS] ${line}`);
}

function setObsPermissionUi({ showButton, message = "" }) {
  if (!isObsMode) return;
  if (obsPermBtn) obsPermBtn.hidden = !showButton;
  if (obsError) {
    if (message) {
      obsError.hidden = false;
      obsError.textContent = message;
    } else {
      obsError.hidden = true;
      obsError.textContent = "";
    }
  }
}

/** getUserMedia first (before models). Times out — OBS CEF often hangs with no prompt. */
async function requestMediaStream() {
  if (!navigator.mediaDevices?.getUserMedia) {
    const err = new Error("navigator.mediaDevices.getUserMedia indisponível (contexto inseguro ou CEF sem mediaDevices)");
    err.name = "NotSupportedError";
    setObsDebug(`getUserMedia: rejected — ${err.name}: ${err.message}`);
    throw err;
  }

  const secure = window.isSecureContext;
  setObsDebug(`contexto: secure=${secure} origin=${location.origin}`);
  setObsDebug("getUserMedia: pending (video+audio)…");

  const constraints = {
    audio: true,
    video: {
      facingMode: "user",
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 }
    }
  };

  const timeoutMs = 12000;
  let timer;
  try {
    const streamResult = await Promise.race([
      navigator.mediaDevices.getUserMedia(constraints),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(
            `timeout ${timeoutMs}ms — prompt provavelmente bloqueado pelo OBS CEF. ${OBS_CEF_HINT}`
          );
          err.name = "TimeoutError";
          reject(err);
        }, timeoutMs);
      })
    ]);
    clearTimeout(timer);
    setObsDebug(
      `getUserMedia: resolved (tracks: ${streamResult.getTracks().map(t => t.kind).join(", ")})`
    );
    return streamResult;
  } catch (error) {
    clearTimeout(timer);
    setObsDebug(`getUserMedia: rejected — ${error?.name || "Error"}: ${errorMessage(error)}`);
    throw error;
  }
}

/** "granted" | "denied" | "prompt" | "unknown" for camera+mic together. */
async function getMediaPermissionState() {
  if (!navigator.permissions?.query) return "unknown";
  try {
    const [cam, mic] = await Promise.all([
      navigator.permissions.query({ name: "camera" }),
      navigator.permissions.query({ name: "microphone" })
    ]);
    if (cam.state === "granted" && mic.state === "granted") return "granted";
    if (cam.state === "denied" || mic.state === "denied") return "denied";
    return "prompt";
  } catch {
    return "unknown";
  }
}

const MODEL = {
  face: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  pose: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
  hand: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
  // Served from /public so the WASM always matches the installed package version.
  wasm: "/mediapipe/wasm"
};

// Palm hull (closed fill): wrist → thumb CMC → finger MCPs → wrist.
const HAND_PALM = [0, 1, 5, 9, 13, 17];
// Fingers only as stick segments (no open palm spokes).
const HAND_FINGER_CONNECTIONS = [
  [1, 2], [2, 3], [3, 4],
  [5, 6], [6, 7], [7, 8],
  [9, 10], [10, 11], [11, 12],
  [13, 14], [14, 15], [15, 16],
  [17, 18], [18, 19], [19, 20]
];

let faceLandmarker;
let poseLandmarker;
let handLandmarker;
let stream;
let rafId;
let lastVideoTime = -1;
let running = false;
let smooth = Number(smoothRange?.value ?? 0.72);
let smoothed = {};
let latestFace = null;
let latestPose = null;
let latestHands = null;
/** Results used for drawing (raw detection or held last-known during grace). */
let renderFace = null;
let renderPose = null;
let renderHands = null;
const faceHold = { data: null, lostAt: 0 };
const poseHold = { data: null, lostAt: 0 };
const leftHandHold = { data: null, lostAt: 0 };
const rightHandHold = { data: null, lostAt: 0 };
let lastHandDiagAt = 0;
let lastHandDiagCount = -1;

// Mic → AudioContext/AnalyserNode (was not wired; getUserMedia used audio: false)
let audioCtx = null;
let analyser = null;
let audioSource = null;
let timeDomain = null;
let smoothedAudioJaw = 0;
let lastVoice = { speaking: false, pitchHz: 0, rms: 0, audioJaw: 0 };

const VOICE_RMS_THRESHOLD = 0.018;
const PITCH_MIN_HZ = 85;
const PITCH_MAX_HZ = 380;

// Hold last-known face/pose/hands briefly so brief detection gaps don't flicker.
// ~250ms ≈ 7–8 frames at 30fps (tune here).
const DETECTION_HOLD_MS = 250;

const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v));
const mix = (a, b, t) => a + (b - a) * t;
const point = (landmarks, index, w, h) => {
  const p = landmarks?.[index];
  return p ? { x: p.x * w, y: p.y * h, z: p.z ?? 0, visibility: p.visibility ?? 1 } : null;
};

/**
 * Project pose worldLandmarks (meters) into normalized image xy via a similarity
 * fit against the paired image landmarks. Keep world z for depth/occlusion.
 * Image landmarks are MediaPipe's calibrated projection of the same joints.
 */
function projectWorldLandmarks2D(worldMarks, imageMarks) {
  if (!worldMarks?.length && !imageMarks?.length) return null;
  if (!worldMarks?.length) return cloneLandmarks(imageMarks);
  if (!imageMarks?.length) {
    return worldMarks.map(p => ({
      x: p.x,
      y: p.y,
      z: p.z ?? 0,
      visibility: p.visibility ?? 1
    }));
  }

  const pairs = [];
  const count = Math.min(worldMarks.length, imageMarks.length);
  for (let i = 0; i < count; i++) {
    const w = worldMarks[i];
    const im = imageMarks[i];
    if (!w || !im) continue;
    if ((im.visibility ?? 1) < 0.25) continue;
    pairs.push({ w, im });
  }
  if (pairs.length < 2) {
    return imageMarks.map((im, i) => ({
      x: im.x,
      y: im.y,
      z: worldMarks[i]?.z ?? im.z ?? 0,
      visibility: im.visibility ?? 1
    }));
  }

  let cxW = 0;
  let cyW = 0;
  let cxI = 0;
  let cyI = 0;
  for (const { w, im } of pairs) {
    cxW += w.x;
    cyW += w.y;
    cxI += im.x;
    cyI += im.y;
  }
  const n = pairs.length;
  cxW /= n;
  cyW /= n;
  cxI /= n;
  cyI /= n;

  let sumWW = 0;
  let sumII = 0;
  for (const { w, im } of pairs) {
    const dwx = w.x - cxW;
    const dwy = w.y - cyW;
    const dix = im.x - cxI;
    const diy = im.y - cyI;
    sumWW += dwx * dwx + dwy * dwy;
    sumII += dix * dix + diy * diy;
  }
  const scale = sumWW > 1e-12 ? Math.sqrt(sumII / sumWW) : 1;

  return worldMarks.map((w, i) => {
    const im = imageMarks[i];
    return {
      x: (w.x - cxW) * scale + cxI,
      y: (w.y - cyW) * scale + cyI,
      z: w.z ?? 0,
      visibility: im?.visibility ?? 1
    };
  });
}

function smoothPoint(key, p, snapDist = 0) {
  if (!p) return smoothed[key] ?? null;
  const old = smoothed[key];
  // Large jumps (handedness flip / re-detect) — snap instead of stretching trails.
  if (old && snapDist > 0) {
    const dx = old.x - p.x;
    const dy = old.y - p.y;
    if (dx * dx + dy * dy > snapDist * snapDist) {
      smoothed[key] = { x: p.x, y: p.y };
      return smoothed[key];
    }
  }
  const next = old
    ? { x: mix(old.x, p.x, 1 - smooth), y: mix(old.y, p.y, 1 - smooth) }
    : { x: p.x, y: p.y };
  smoothed[key] = next;
  return next;
}

function blendshape(face, name) {
  const categories = face?.categories ?? [];
  return categories.find(item => item.categoryName === name)?.score ?? 0;
}

async function startAudioAnalysis(mediaStream) {
  stopAudioAnalysis();
  const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextCtor || !mediaStream.getAudioTracks().length) return;

  audioCtx = new AudioContextCtor();
  if (audioCtx.state === "suspended") await audioCtx.resume();

  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.7;
  timeDomain = new Float32Array(analyser.fftSize);

  audioSource = audioCtx.createMediaStreamSource(mediaStream);
  audioSource.connect(analyser);
}

function stopAudioAnalysis() {
  try { audioSource?.disconnect(); } catch { /* already disconnected */ }
  audioSource = null;
  analyser = null;
  timeDomain = null;
  if (audioCtx) {
    audioCtx.close().catch(() => {});
    audioCtx = null;
  }
  smoothedAudioJaw = 0;
  lastVoice = { speaking: false, pitchHz: 0, rms: 0, audioJaw: 0 };
}

/** Autocorrelation pitch estimate in the speech band (Hz), or 0 if unvoiced/noise. */
function estimatePitchHz(samples, sampleRate) {
  const size = samples.length;
  let rms = 0;
  for (let i = 0; i < size; i++) rms += samples[i] * samples[i];
  rms = Math.sqrt(rms / size);
  if (rms < VOICE_RMS_THRESHOLD * 0.6) return 0;

  const minLag = Math.floor(sampleRate / PITCH_MAX_HZ);
  const maxLag = Math.min(Math.floor(sampleRate / PITCH_MIN_HZ), size - 1);
  let bestLag = -1;
  let bestCorr = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = 0; i < size - lag; i++) corr += samples[i] * samples[i + lag];
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (bestLag < 0 || bestCorr < 0.01) return 0;
  return sampleRate / bestLag;
}

function sampleVoice() {
  if (!analyser || !timeDomain || !audioCtx) {
    lastVoice = { speaking: false, pitchHz: 0, rms: 0, audioJaw: 0 };
    return lastVoice;
  }

  analyser.getFloatTimeDomainData(timeDomain);
  let sum = 0;
  for (let i = 0; i < timeDomain.length; i++) sum += timeDomain[i] * timeDomain[i];
  const rms = Math.sqrt(sum / timeDomain.length);
  const speaking = rms >= VOICE_RMS_THRESHOLD;
  const pitchHz = speaking ? estimatePitchHz(timeDomain, audioCtx.sampleRate) : 0;

  // Map pitch height → jaw openness; fall back to RMS when pitch is unvoiced.
  let audioJaw = 0;
  if (speaking) {
    const fromPitch = pitchHz > 0
      ? clamp((pitchHz - PITCH_MIN_HZ) / (PITCH_MAX_HZ - PITCH_MIN_HZ))
      : 0;
    const fromEnergy = clamp((rms - VOICE_RMS_THRESHOLD) / 0.12);
    audioJaw = pitchHz > 0
      ? clamp(fromPitch * 0.75 + fromEnergy * 0.25)
      : fromEnergy;
  }

  smoothedAudioJaw = mix(smoothedAudioJaw, audioJaw, speaking ? 0.45 : 0.25);
  lastVoice = { speaking, pitchHz, rms, audioJaw: speaking ? smoothedAudioJaw : 0 };
  return lastVoice;
}

async function createLandmarkers(vision, delegate) {
  return Promise.all([
    FaceLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL.face, delegate },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: true
    }),
    PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL.pose, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.45,
      minPosePresenceConfidence: 0.45,
      minTrackingConfidence: 0.45
    }),
    HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL.hand, delegate },
      // IMAGE: palm detection every frame (VIDEO can stall on one hand).
      // Dual-hand + ~0.35 conf mirrors VKamera Holistic's reliable two-hand path
      // (Holistic exposes left/right streams; Tasks HandLandmarker needs numHands:2).
      runningMode: "IMAGE",
      numHands: 2,
      minHandDetectionConfidence: 0.35,
      minHandPresenceConfidence: 0.35,
      minTrackingConfidence: 0.35
    })
  ]);
}

async function ensureDualHandOptions(landmarker) {
  if (!landmarker?.setOptions) return;
  await landmarker.setOptions({
    runningMode: "IMAGE",
    numHands: 2,
    minHandDetectionConfidence: 0.35,
    minHandPresenceConfidence: 0.35,
    minTrackingConfidence: 0.35
  });
  console.log("[hands] HandLandmarker options: IMAGE, numHands=2, conf=0.35");
}

async function loadModels() {
  setStatus("Carregando modelos…");
  statusDot?.classList.add("busy");
  const vision = await FilesetResolver.forVisionTasks(MODEL.wasm);

  try {
    [faceLandmarker, poseLandmarker, handLandmarker] = await createLandmarkers(vision, "GPU");
  } catch (gpuError) {
    console.warn("GPU indisponível, tentando CPU…", gpuError);
    setStatus("Carregando modelos (CPU)…");
    [faceLandmarker, poseLandmarker, handLandmarker] = await createLandmarkers(vision, "CPU");
  }
  await ensureDualHandOptions(handLandmarker);
}

function errorMessage(error) {
  if (!error) return "erro desconhecido";
  if (typeof error === "string") return error;
  return error.message || error.name || String(error);
}

async function startCamera() {
  if (startBtn) startBtn.disabled = true;
  if (obsPermBtn) obsPermBtn.disabled = true;
  setObsPermissionUi({ showButton: false, message: isObsMode ? "Solicitando câmera/mic…" : "" });
  try {
    // Request media FIRST so a click isn't spent waiting on model download.
    // (OBS CEF often never shows a permission UI without launch flags.)
    stream = await requestMediaStream();
    // Same video tracks for MediaPipe (#video) and the OBS corner preview — one getUserMedia.
    const videoOnly = new MediaStream(stream.getVideoTracks());
    video.srcObject = videoOnly;
    if (obsCamPreview) {
      obsCamPreview.srcObject = videoOnly;
      obsCamPreview.play().catch(() => {});
    }
    await video.play();

    setObsDebug("carregando modelos MediaPipe…");
    setObsPermissionUi({ showButton: false, message: isObsMode ? "Carregando modelos…" : "" });
    if (!faceLandmarker || !poseLandmarker || !handLandmarker) await loadModels();
    setObsDebug("modelos OK");

    try {
      await startAudioAnalysis(stream);
    } catch (audioError) {
      console.warn("Áudio indisponível, usando só visão para a boca:", audioError);
      setObsDebug(`áudio: falhou (${errorMessage(audioError)}) — seguindo só com vídeo`);
    }
    resizeCanvas();
    running = true;
    if (emptyState) emptyState.hidden = true;
    setStatus("Rastreamento ativo");
    statusDot?.classList.remove("busy");
    statusDot?.classList.add("live");
    if (stopBtn) stopBtn.disabled = false;
    setObsPermissionUi({ showButton: false, message: "" });
    // Keep obsDebug available for live hand-count diagnostics.
    renderLoop();
  } catch (error) {
    console.error(error);
    statusDot?.classList.remove("busy", "live");
    const isPerm = error?.name === "NotAllowedError" || error?.name === "NotFoundError";
    const isTimeout = error?.name === "TimeoutError";
    const msg = error?.name === "NotAllowedError"
      ? "Permita o acesso à câmera/microfone"
      : isTimeout
        ? "getUserMedia travou (sem prompt)"
        : "Não foi possível iniciar";
    setStatus(msg);
    if (startBtn) startBtn.disabled = false;
    if (obsPermBtn) obsPermBtn.disabled = false;
    if (isObsMode) {
      setObsPermissionUi({
        showButton: true,
        message: (isPerm || isTimeout)
          ? `${msg}. ${OBS_CEF_HINT}`
          : `${msg}: ${errorMessage(error)}`
      });
    } else {
      alert(`Erro ao iniciar a câmera/modelos: ${errorMessage(error)}`);
    }
  }
}

function stopCamera() {
  running = false;
  cancelAnimationFrame(rafId);
  stopAudioAnalysis();
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  video.srcObject = null;
  if (obsCamPreview) obsCamPreview.srcObject = null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (startBtn) startBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;
  if (emptyState) emptyState.hidden = false;
  setStatus("Câmera desligada");
  statusDot?.classList.remove("live", "busy");
  setReadout(faceState, "Aguardando");
  setReadout(poseState, "Aguardando");
  setReadout(handState, "Aguardando");
  latestHands = null;
  renderFace = null;
  renderPose = null;
  renderHands = null;
  faceHold.data = null; faceHold.lostAt = 0;
  poseHold.data = null; poseHold.lostAt = 0;
  leftHandHold.data = null; leftHandHold.lostAt = 0;
  rightHandHold.data = null; rightHandHold.lostAt = 0;
  smoothed = {};
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  // Match the laid-out stage size. Using window.innerWidth/Height (OBS fallback)
  // on the main page made the bitmap much larger than the CSS box, so drawing in
  // clientWidth coords only filled a corner after the browser scaled the canvas.
  let cssW = rect.width;
  let cssH = rect.height;
  if (isObsMode) {
    cssW = Math.max(cssW, window.innerWidth || 0, 2);
    cssH = Math.max(cssH, window.innerHeight || 0, 2);
  } else {
    cssW = Math.max(cssW, 2);
    cssH = Math.max(cssH, 2);
  }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const nextW = Math.round(cssW * dpr);
  const nextH = Math.round(cssH * dpr);
  if (canvas.width !== nextW || canvas.height !== nextH) {
    canvas.width = nextW;
    canvas.height = nextH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w: cssW, h: cssH };
}

function cloneLandmarks(marks) {
  if (!marks) return null;
  return marks.map(p => ({
    x: p.x,
    y: p.y,
    z: p.z,
    visibility: p.visibility
  }));
}

function cloneBlendshapes(face) {
  if (!face) return null;
  return {
    ...face,
    categories: (face.categories || []).map(c => ({ ...c }))
  };
}

/** Keep last payload for DETECTION_HOLD_MS after loss, then clear. */
function holdSample(slot, present, payload, now) {
  if (present && payload != null) {
    slot.data = payload;
    slot.lostAt = 0;
    return slot.data;
  }
  if (slot.data) {
    if (!slot.lostAt) slot.lostAt = now;
    if (now - slot.lostAt < DETECTION_HOLD_MS) return slot.data;
    slot.data = null;
    slot.lostAt = 0;
  }
  return null;
}

function normalizeHandSide(name) {
  if (!name) return null;
  const n = String(name).toLowerCase();
  if (n === "left" || n.startsWith("left")) return "Left";
  if (n === "right" || n.startsWith("right")) return "Right";
  return null;
}

/** Rows may be Category[][] or Category[] depending on Tasks build. */
function handSideLabelFrom(rows, handIndex) {
  const entry = rows?.[handIndex];
  const cat = Array.isArray(entry) ? entry[0] : entry;
  if (!cat || typeof cat !== "object") return null;
  return normalizeHandSide(cat.categoryName || cat.displayName);
}

function handSideScoreFrom(rows, handIndex) {
  const entry = rows?.[handIndex];
  const cat = Array.isArray(entry) ? entry[0] : entry;
  return cat?.score ?? 0;
}

/** Pose arm chains: shoulder → elbow → wrist (must be on-screen to accept a hand). */
const POSE_ARM_IDX = {
  Left: [11, 13, 15],
  Right: [12, 14, 16]
};

/** True if a pose joint is present, visible, and inside the image frame. */
function isPoseJointOnScreen(poseImage, index) {
  const p = poseImage?.[index];
  if (!p) return false;
  if ((p.visibility ?? 1) < 0.25) return false;
  // Small margin: joints near the edge still count as "in frame".
  if (p.x < -0.05 || p.x > 1.05 || p.y < -0.05 || p.y > 1.05) return false;
  return true;
}

/**
 * Require the full pose arm for that side (shoulder/elbow/wrist) before accepting
 * a HandLandmarker hit — kills phantom opposite-hand detections when that arm
 * is off-camera.
 */
function isPoseArmVisible(poseImage, side) {
  const indices = POSE_ARM_IDX[side];
  if (!indices?.length || !poseImage?.length) return false;
  return indices.every(i => isPoseJointOnScreen(poseImage, i));
}

/** Drop hands whose pose arm is missing or off-screen (before DETECTION_HOLD). */
function filterHandsByPoseArm(bySide, poseImage) {
  return {
    Left: bySide?.Left && isPoseArmVisible(poseImage, "Left") ? bySide.Left : null,
    Right: bySide?.Right && isPoseArmVisible(poseImage, "Right") ? bySide.Right : null
  };
}

/** Split HandLandmarker result into subject Left/Right (clone image + world). */
function extractHandsBySide(hands) {
  const out = { Left: null, Right: null };
  const marksList = hands?.landmarks || [];
  const worldList = hands?.worldLandmarks || [];
  const rows = hands?.handednesses || hands?.handedness || [];
  marksList.forEach((marks, handIndex) => {
    if (!marks?.length) return;
    let side = handSideLabelFrom(rows, handIndex);
    if (side !== "Left" && side !== "Right") {
      // Unlabeled: fill first free side slot (stable enough for hold keys).
      side = !out.Left ? "Left" : !out.Right ? "Right" : null;
    }
    if (!side) return;
    const prev = out[side];
    if (prev && handSideScoreFrom(rows, handIndex) < handSideScoreFrom(rows, prev.handIndex)) {
      return;
    }
    out[side] = {
      marks: cloneLandmarks(marks),
      worldMarks: cloneLandmarks(worldList[handIndex]),
      handIndex
    };
  });
  return out;
}

function buildHandsResult(left, right) {
  const landmarks = [];
  const worldLandmarks = [];
  const handedness = [];
  const sides = [];
  const pushSide = (entry, label) => {
    if (!entry?.marks?.length) return;
    // Image landmarks for 2D stick proportions — world xy×shoulder scale bent fingers.
    landmarks.push(entry.marks);
    worldLandmarks.push(entry.worldMarks || null);
    handedness.push([{ categoryName: label, score: 1 }]);
    sides.push(label);
  };
  pushSide(left, "Left");
  pushSide(right, "Right");
  if (!landmarks.length) return null;
  return { landmarks, worldLandmarks, handedness, handednesses: handedness, sides };
}

/** After each detect: freeze last face/pose/hands briefly instead of snapping away. */
function refreshHeldDetections(now) {
  const facePresent = !!(latestFace?.faceLandmarks?.[0]);
  const facePayload = facePresent
    ? {
        faceLandmarks: [cloneLandmarks(latestFace.faceLandmarks[0])],
        faceBlendshapes: latestFace.faceBlendshapes?.[0]
          ? [cloneBlendshapes(latestFace.faceBlendshapes[0])]
          : latestFace.faceBlendshapes
      }
    : null;
  renderFace = holdSample(faceHold, facePresent, facePayload, now);

  // Prefer worldLandmarks for depth; project to 2D stick coords via image pairing.
  const poseImage = latestPose?.landmarks?.[0];
  const poseWorld = latestPose?.worldLandmarks?.[0];
  const posePresent = !!(poseImage || poseWorld);
  const posePayload = posePresent
    ? {
        landmarks: [projectWorldLandmarks2D(poseWorld, poseImage)],
        worldLandmarks: [cloneLandmarks(poseWorld)],
        imageLandmarks: [cloneLandmarks(poseImage)]
      }
    : null;
  renderPose = holdSample(poseHold, posePresent, posePayload, now);

  // Validate against live pose arms BEFORE hold — phantom hands must not enter grace.
  const bySideRaw = extractHandsBySide(latestHands);
  const bySide = filterHandsByPoseArm(bySideRaw, poseImage);
  const heldLeft = holdSample(leftHandHold, !!bySide.Left, bySide.Left, now);
  const heldRight = holdSample(rightHandHold, !!bySide.Right, bySide.Right, now);
  renderHands = buildHandsResult(heldLeft, heldRight);
}

function renderLoop() {
  if (!running) return;
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const now = performance.now();
    try {
      latestFace = faceLandmarker.detectForVideo(video, now);
      latestPose = poseLandmarker.detectForVideo(video, now);
      // Hands use IMAGE mode → detect(), not detectForVideo().
      latestHands = handLandmarker.detect(video);
      refreshHeldDetections(now);
      drawAvatar();
    } catch (error) {
      console.warn("Falha no frame:", error);
    }
  }
  rafId = requestAnimationFrame(renderLoop);
}

/** MediaPipe HandLandmarker handedness for one hand index ("Left" | "Right" | null). */
function handSideLabel(handIndex) {
  const rows = renderHands?.handednesses || renderHands?.handedness || [];
  return handSideLabelFrom(rows, handIndex);
}

function handSideScore(handIndex) {
  const rows = renderHands?.handednesses || renderHands?.handedness || [];
  return handSideScoreFrom(rows, handIndex);
}

function drawAvatar() {
  // Keep bitmap in sync with the stage every frame (layout can change without window resize).
  const sized = resizeCanvas();
  let w = sized.w;
  let h = sized.h;
  if (w < 2 || h < 2) {
    w = Math.max(canvas.clientWidth || window.innerWidth || 0, 2);
    h = Math.max(canvas.clientHeight || window.innerHeight || 0, 2);
  }
  // clearRect with alpha:true leaves a transparent bitmap (needed for OBS).
  ctx.clearRect(0, 0, w, h);

  const mirror = mirrorEnabled();
  ctx.save();
  if (mirror) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }

  // Prefer held render* (grace) so brief losses freeze in place instead of vanishing.
  // Pose stick: world→2D projected. Hands: image landmarks (correct finger proportions).
  const pose = renderPose?.landmarks?.[0];
  const face = renderFace?.faceBlendshapes?.[0];
  // FaceLandmarker has no worldLandmarks — keep image mesh for brows/expressions.
  const faceMarks = renderFace?.faceLandmarks?.[0];

  const handCount = renderHands?.landmarks?.length ?? 0;
  const handLabels = (renderHands?.handednesses || renderHands?.handedness || [])
    .map(h => h?.[0]?.categoryName || "?")
    .join("+");
  const liveHandCount = latestHands?.landmarks?.length ?? 0;
  // Throttled diag: live detect count vs held render count.
  const diagNow = performance.now();
  if (diagNow - lastHandDiagAt > 1000 || handCount !== lastHandDiagCount) {
    lastHandDiagAt = diagNow;
    lastHandDiagCount = handCount;
    const msg = `[hands] live=${liveHandCount} render=${handCount}${handLabels ? ` (${handLabels})` : ""}`;
    console.log(msg);
    if (isObsMode) setObsDebug(msg);
  }
  setReadout(poseState, pose ? "Detectado" : "Não detectado");
  setReadout(faceState, faceMarks ? "Detectado" : "Não detectado");
  setReadout(
    handState,
    handCount > 0
      ? `${handCount} detectada${handCount > 1 ? "s" : ""}${handLabels ? ` · ${handLabels}` : ""}`
      : "Não detectado"
  );

  // Pose landmark indices: shoulders 11/12, elbows 13/14, wrists 15/16, hips 23/24.
  const getPose = (key, index) => {
    const p = point(pose, index, w, h);
    if (p && p.visibility < 0.25) return smoothed[key] ?? null;
    return smoothPoint(key, p);
  };

  const leftShoulder = getPose("ls", 11);
  const rightShoulder = getPose("rs", 12);
  const leftElbow = getPose("le", 13);
  const rightElbow = getPose("re", 14);
  const leftWrist = getPose("lw", 15);
  const rightWrist = getPose("rw", 16);
  const leftHip = getPose("lh", 23);
  const rightHip = getPose("rh", 24);
  const nose = getPose("nose", 0);

  // Face-mesh cheek span → stick-head radius. 0.58 tracked only the tight face
  // oval and left a long neck; 0.85 fills the skull and shortens the neck bone.
  const HEAD_SCALE = 0.85;

  let headCenter = nose;
  let headRadius = 52;
  let tilt = 0;

  const shoulderCenter = leftShoulder && rightShoulder
    ? { x: (leftShoulder.x + rightShoulder.x) / 2, y: (leftShoulder.y + rightShoulder.y) / 2 }
    : null;
  const shoulderWidth = leftShoulder && rightShoulder
    ? Math.hypot(rightShoulder.x - leftShoulder.x, rightShoulder.y - leftShoulder.y)
    : null;

  if (faceMarks?.length) {
    const a = point(faceMarks, 234, w, h);
    const b = point(faceMarks, 454, w, h);
    const top = point(faceMarks, 10, w, h);
    const bottom = point(faceMarks, 152, w, h);
    if (a && b && top && bottom) {
      headCenter = smoothPoint("head", { x: (a.x + b.x) / 2, y: (top.y + bottom.y) / 2 });
      const fromFace = Math.hypot(b.x - a.x, b.y - a.y) * HEAD_SCALE;
      // Soft pull toward classic stick proportion (~1/3 of shoulder span)
      const fromBody = shoulderWidth != null ? shoulderWidth * 0.33 : fromFace;
      headRadius = clamp(mix(fromFace, fromBody, 0.3), 36, 120);
      tilt = Math.atan2(b.y - a.y, b.x - a.x);
    }
  } else if (nose) {
    headCenter = { x: nose.x, y: nose.y - 32 };
    if (shoulderWidth != null) headRadius = clamp(shoulderWidth * 0.33, 36, 120);
  }

  if (!headCenter && leftShoulder && rightShoulder) {
    headCenter = { x: shoulderCenter.x, y: shoulderCenter.y - shoulderWidth * 0.55 };
    headRadius = clamp(shoulderWidth * 0.33, 36, 120);
  }
  const hipCenter = leftHip && rightHip
    ? { x: (leftHip.x + rightHip.x) / 2, y: (leftHip.y + rightHip.y) / 2 }
    : shoulderCenter ? { x: shoulderCenter.x, y: shoulderCenter.y + 180 } : null;

  // OBS window look tiny in Window Capture; zoom around the torso (was 1.0).
  // Cap zoom so hands stay on-canvas (fixed 1.55 pushed extremities off-screen).
  const OBS_DRAW_SCALE_TARGET = 1.55; // was 1.0 before OBS zoom
  if (isObsMode) {
    const pivot = shoulderCenter
      || (headCenter && hipCenter
        ? { x: (headCenter.x + hipCenter.x) / 2, y: (headCenter.y + hipCenter.y) / 2 }
        : null)
      || headCenter
      || { x: w * 0.5, y: h * 0.42 };

    const fitPoints = [
      headCenter, leftShoulder, rightShoulder, leftElbow, rightElbow,
      leftWrist, rightWrist, leftHip, rightHip, hipCenter
    ];
    if (handCount > 0) {
      renderHands.landmarks.forEach(marks => {
        marks.forEach(lm => fitPoints.push({ x: lm.x * w, y: lm.y * h }));
      });
    }

    let fitScale = OBS_DRAW_SCALE_TARGET;
    const margin = 28;
    for (const p of fitPoints) {
      if (!p) continue;
      const dx = p.x - pivot.x;
      const dy = p.y - pivot.y;
      if (dx > 1e-3) fitScale = Math.min(fitScale, (w - margin - pivot.x) / dx);
      if (dx < -1e-3) fitScale = Math.min(fitScale, (margin - pivot.x) / dx);
      if (dy > 1e-3) fitScale = Math.min(fitScale, (h - margin - pivot.y) / dy);
      if (dy < -1e-3) fitScale = Math.min(fitScale, (margin - pivot.y) / dy);
    }
    const OBS_DRAW_SCALE = clamp(fitScale, 1.15, OBS_DRAW_SCALE_TARGET);

    ctx.translate(pivot.x, pivot.y);
    ctx.scale(OBS_DRAW_SCALE, OBS_DRAW_SCALE);
    ctx.translate(-pivot.x, -pivot.y);
  }

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#f8fafc";
  ctx.fillStyle = "#111827";
  ctx.lineWidth = Math.max(5, headRadius * 0.12);

  // Base of the head circle (accounts for head tilt)
  const headBase = headCenter
    ? {
        x: headCenter.x + Math.sin(tilt) * headRadius,
        y: headCenter.y + Math.cos(tilt) * headRadius
      }
    : null;

  // Neck: base of head → top of torso (shoulder midpoint)
  if (headBase && shoulderCenter) {
    line(headBase, shoulderCenter);
  }

  // Torso (spine): midpoint between shoulders → hips
  if (shoulderCenter && hipCenter) {
    line(shoulderCenter, hipCenter);
  } else if (headBase) {
    line(headBase, { x: headBase.x, y: headBase.y + 150 });
  }

  // Shoulder girdle: connects both arm roots to the torso spine
  if (leftShoulder && rightShoulder) {
    line(leftShoulder, rightShoulder);
  } else if (shoulderCenter) {
    if (leftShoulder) line(shoulderCenter, leftShoulder);
    if (rightShoulder) line(shoulderCenter, rightShoulder);
  }

  // Bind arms by MediaPipe Left/Right. Hands always paint last (over head) — no z cull.
  let leftArmEnd = leftWrist;
  let rightArmEnd = rightWrist;
  const handsBySide = { Left: null, Right: null };
  const handSnap = Math.min(w, h) * 0.22;
  if (handCount > 0 && renderHands?.landmarks) {
    renderHands.landmarks.forEach((marks, handIndex) => {
      if (!marks?.length) return;
      let side = handSideLabel(handIndex);
      if (side !== "Left" && side !== "Right") {
        const tip = { x: marks[0].x * w, y: marks[0].y * h };
        const dist2 = (a, b) => {
          if (!a || !b) return Infinity;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          return dx * dx + dy * dy;
        };
        const dL = handsBySide.Left ? Infinity : dist2(tip, leftWrist);
        const dR = handsBySide.Right ? Infinity : dist2(tip, rightWrist);
        if (dL <= dR && Number.isFinite(dL)) side = "Left";
        else if (Number.isFinite(dR)) side = "Right";
        else side = !handsBySide.Left ? "Left" : "Right";
      }
      const prev = handsBySide[side];
      if (!prev || handSideScore(handIndex) >= handSideScore(prev.handIndex)) {
        handsBySide[side] = { marks, handIndex, side };
      }
    });

    const wristOf = (entry) => {
      if (!entry?.marks?.[0]) return null;
      const keySide = entry.side === "Left" ? "L" : entry.side === "Right" ? "R" : entry.handIndex;
      return smoothPoint(
        `hand${keySide}_0`,
        { x: entry.marks[0].x * w, y: entry.marks[0].y * h },
        handSnap
      );
    };
    if (handsBySide.Left) leftArmEnd = wristOf(handsBySide.Left) || leftArmEnd;
    if (handsBySide.Right) rightArmEnd = wristOf(handsBySide.Right) || rightArmEnd;
  }

  // Pose arm on-screen but no real/held hand → placeholder at pose wrist (15/16).
  const poseImgForArm = renderPose?.imageLandmarks?.[0];
  const usePlaceholder = (side) =>
    !handsBySide[side] && isPoseArmVisible(poseImgForArm, side);

  const leftPlaceholder = usePlaceholder("Left");
  const rightPlaceholder = usePlaceholder("Right");

  // Draw order: body/limbs → head → hands last (always on top of face).
  drawLimb(leftShoulder, leftElbow, leftArmEnd, !handsBySide.Left && !leftPlaceholder);
  drawLimb(rightShoulder, rightElbow, rightArmEnd, !handsBySide.Right && !rightPlaceholder);

  if (headCenter) drawHead(headCenter, headRadius, tilt, face, faceMarks, w, h);

  // Real image-landmark hands (then placeholders) — last so they cover the head.
  if (handCount > 0 && renderHands?.landmarks) {
    const prevWidth = ctx.lineWidth;
    ctx.lineWidth = Math.max(3, headRadius * 0.07);
    renderHands.landmarks.forEach((marks, handIndex) => {
      if (!marks?.length) return;
      const side = handSideLabel(handIndex);
      const key = side === "Left" ? "L" : side === "Right" ? "R" : handIndex;
      drawStickHand(marks, key, w, h, handSnap);
    });
    ctx.lineWidth = prevWidth;
  }

  const handStroke = Math.max(3, headRadius * 0.07);
  const placeholderSize = clamp(headRadius * 0.28, 14, 36);
  if (leftPlaceholder || rightPlaceholder) {
    const prevWidth = ctx.lineWidth;
    ctx.lineWidth = handStroke;
    if (leftPlaceholder) drawPlaceholderHand(leftWrist, leftElbow, placeholderSize);
    if (rightPlaceholder) drawPlaceholderHand(rightWrist, rightElbow, placeholderSize);
    ctx.lineWidth = prevWidth;
  }

  if (debugEnabled() && pose) {
    [leftShoulder, rightShoulder, leftElbow, rightElbow, leftWrist, rightWrist, leftHip, rightHip].forEach(p => {
      if (!p) return;
      ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = "#38bdf8"; ctx.fill();
    });
  }
  ctx.restore();

  function line(a, b) {
    if (!a || !b) return;
    // In OBS/Chrome, page bg is transparent→white; light-only strokes vanish.
    // Dark understroke keeps the stick visible on white and on any OBS scene.
    if (isObsMode) {
      const lw = ctx.lineWidth;
      ctx.save();
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = lw + 3;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = "#f8fafc";
    }
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  function drawLimb(shoulder, elbow, wrist, drawWristDot = true) {
    if (shoulder && elbow) line(shoulder, elbow);
    if (elbow && wrist) line(elbow, wrist);
    if (drawWristDot && wrist) {
      ctx.beginPath(); ctx.arc(wrist.x, wrist.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = "#f8fafc"; ctx.fill();
    }
  }

  /** Shared stick-hand paint: dark palm fill + white stroke/fingers (real + placeholder). */
  function paintStickHandPoints(pts) {
    if (!pts?.length) return;
    const palm = HAND_PALM.map(i => pts[i]).filter(Boolean);
    if (palm.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(palm[0].x, palm[0].y);
      for (let i = 1; i < palm.length; i++) ctx.lineTo(palm[i].x, palm[i].y);
      ctx.closePath();
      ctx.fillStyle = "#111827";
      ctx.fill();
      if (isObsMode) {
        const lw = ctx.lineWidth;
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = lw + 3;
        ctx.stroke();
        ctx.lineWidth = lw;
      }
      ctx.strokeStyle = "#f8fafc";
      ctx.stroke();
    }

    ctx.strokeStyle = "#f8fafc";
    for (const [ia, ib] of HAND_FINGER_CONNECTIONS) {
      line(pts[ia], pts[ib]);
    }
  }

  function drawStickHand(landmarks, handIndex, width, height, snapDist = 0) {
    if (!landmarks?.length) return;
    const pts = landmarks.map((lm, i) =>
      smoothPoint(`hand${handIndex}_${i}`, { x: lm.x * width, y: lm.y * height }, snapDist)
    );
    paintStickHandPoints(pts);

    if (debugEnabled()) {
      pts.forEach(p => {
        if (!p) return;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = "#38bdf8";
        ctx.fill();
      });
    }
  }

  /**
   * Open-palm stub at the pose wrist when HandLandmarker has no real/held hand.
   * Builds a simplified 21-point hand and paints via paintStickHandPoints — same
   * colors, opacity, and stroke as a detected stick hand.
   */
  function drawPlaceholderHand(wrist, elbow, size) {
    if (!wrist) return;
    let dx = 0;
    let dy = 1;
    if (elbow) {
      dx = wrist.x - elbow.x;
      dy = wrist.y - elbow.y;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
    }
    const px = -dy;
    const py = dx;
    const at = (along, across) => ({
      x: wrist.x + dx * along * size + px * across * size,
      y: wrist.y + dy * along * size + py * across * size
    });

    // Synthetic MediaPipe-like topology: wrist + 4 joints per finger.
    const pts = new Array(21);
    pts[0] = { x: wrist.x, y: wrist.y };
    // Thumb (slightly aside), then index→pinky across the palm.
    const fingers = [
      { base: 1, across: -0.85, joints: [0.35, 0.55, 0.75, 0.95], spread: [-0.55, -0.7, -0.85, -0.95] },
      { base: 5, across: -0.45, joints: [0.55, 0.9, 1.2, 1.45], spread: [-0.45, -0.42, -0.4, -0.38] },
      { base: 9, across: -0.1, joints: [0.6, 1.0, 1.35, 1.65], spread: [-0.1, -0.08, -0.05, -0.02] },
      { base: 13, across: 0.25, joints: [0.55, 0.95, 1.25, 1.5], spread: [0.25, 0.28, 0.3, 0.32] },
      { base: 17, across: 0.55, joints: [0.5, 0.85, 1.1, 1.3], spread: [0.55, 0.58, 0.6, 0.62] }
    ];
    for (const f of fingers) {
      for (let j = 0; j < 4; j++) {
        pts[f.base + j] = at(f.joints[j], f.spread[j]);
      }
    }

    paintStickHandPoints(pts);
  }
}

// Face Mesh: upper brows (outer → inner) and eye corners for anchors.
const LEFT_BROW_IDX = [70, 63, 105, 66, 107];
const RIGHT_BROW_IDX = [300, 293, 334, 296, 336];
const RIGHT_EYE_OUTER = 33;
const RIGHT_EYE_INNER = 133;
const LEFT_EYE_OUTER = 263;
const LEFT_EYE_INNER = 362;
const ANGRY_BROW_THRESHOLD = 0.38;
const ANGRY_RAISE_CANCEL = 0.18;

/** Map canvas-space landmark into head-local coords (undo translate + tilt). */
function browToLocal(p, center, tilt) {
  if (!p) return null;
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}

/** Soft radial clip — preferentially pulls X so brow raise (Y) is not eaten. */
function softClipToHead(p, maxR) {
  const d = Math.hypot(p.x, p.y);
  if (d <= maxR || d < 1e-6) return p;
  const scale = maxR / d;
  return {
    x: p.x * mix(1, scale, 0.9),
    y: p.y * mix(1, scale, 0.25)
  };
}

/** Smooth polyline through brow points (midpoint quadratic chain). */
function strokeBrowCurve(localPts) {
  if (localPts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(localPts[0].x, localPts[0].y);
  if (localPts.length === 2) {
    ctx.lineTo(localPts[1].x, localPts[1].y);
  } else if (localPts.length === 3) {
    ctx.quadraticCurveTo(localPts[1].x, localPts[1].y, localPts[2].x, localPts[2].y);
  } else {
    for (let i = 1; i < localPts.length - 1; i++) {
      const midX = (localPts[i].x + localPts[i + 1].x) / 2;
      const midY = (localPts[i].y + localPts[i + 1].y) / 2;
      ctx.quadraticCurveTo(localPts[i].x, localPts[i].y, midX, midY);
    }
    const last = localPts[localPts.length - 1];
    const prev = localPts[localPts.length - 2];
    ctx.quadraticCurveTo(prev.x, prev.y, last.x, last.y);
  }
  ctx.stroke();
}

/**
 * Anchor brow to its eye with compact horizontal scale (0.22) but a dedicated
 * vertical gain so raise/lower still tracks each side independently.
 * Clamp only blocks extreme outliers, not natural brow lifts.
 */
function buildEyeAnchoredBrow(
  browLocal, eyeOuter, eyeInner, stickEyeX, stickEyeY, radius, eyeSize,
  outerUp = 0, innerUp = 0, browDown = 0
) {
  if (!browLocal || browLocal.length < 3 || !eyeOuter || !eyeInner) return null;

  const eyeCx = (eyeOuter.x + eyeInner.x) / 2;
  const eyeCy = (eyeOuter.y + eyeInner.y) / 2;
  const meshEyeW = Math.hypot(eyeInner.x - eyeOuter.x, eyeInner.y - eyeOuter.y) || 1;

  // Horizontal scale stays 0.22. Vertical gain mid-range: near eyes, still tracks raise.
  const BROW_SCALE = 0.22;
  const LIFT_GAIN = 0.30; // was 0.62 → brows flew to the hairline
  const scale = (radius * BROW_SCALE) / meshEyeW;

  const a = browLocal[0];
  const b = browLocal[browLocal.length - 1];
  const chordX = b.x - a.x;
  const chordY = b.y - a.y;
  const chordLen = Math.hypot(chordX, chordY) || 1;
  let nx = -chordY / chordLen;
  let ny = chordX / chordLen;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }

  // Base stay put (0.16). Dynamic lift must actually move Y:
  // blendshapes are the reliable raise signal; mesh delta is a secondary nudge.
  // Previously blend gains were ~0.06–0.10 and softClip scaled Y away — looked "stuck".
  const BROW_BASE_OFFSET = 0.16;
  const REST_LIFT_NORM = -0.42;
  const meanBrowY = browLocal.reduce((s, p) => s + p.y, 0) / browLocal.length;
  const liftNorm = (meanBrowY - eyeCy) / meshEyeW;
  const liftDelta = liftNorm - REST_LIFT_NORM;

  const blendLift = -radius * (outerUp * 0.28 + innerUp * 0.16 - browDown * 0.14);
  const meshLift = liftDelta * radius * LIFT_GAIN;
  const lift = clamp(blendLift + meshLift, -radius * 0.22, radius * 0.14);

  const halfSpan = eyeSize * 1.65;
  const sign = stickEyeX >= 0 ? 1 : -1;

  return browLocal.map((p, i) => {
    const t = i / (browLocal.length - 1);
    const alongX = a.x + chordX * t;
    const alongY = a.y + chordY * t;
    const dev = ((p.x - alongX) * nx + (p.y - alongY) * ny) / chordLen;
    const arch = clamp(dev, -0.35, 0.4) * radius * 0.1;
    // Explicit final Y: base + per-side lift + curve (lift was easy to "lose" in clip).
    const x = stickEyeX + mix(sign * halfSpan, -sign * halfSpan * 0.15, t);
    const y = stickEyeY - radius * BROW_BASE_OFFSET + lift - arch;
    return softClipToHead({ x, y }, radius * 0.92);
  });
}

/** One angry-V stroke for a single side (subject-left → +X, subject-right → -X). */
function strokeAngryVBrowSide(side, eyeGap, eyeSize, eyeY, radius, down) {
  const BROW_V_OFFSET = 0.34;
  const base = eyeY - radius * BROW_V_OFFSET;
  const rise = radius * 0.05;
  const drop = radius * (0.04 + down * 0.1);
  const outer = eyeSize * 1.35;
  const inner = eyeSize * 0.2;
  const gap = side === "left" ? eyeGap : -eyeGap;
  const outerX = side === "left" ? gap + outer : gap - outer;
  const innerX = side === "left" ? gap - inner : gap + inner;

  ctx.beginPath();
  ctx.moveTo(outerX, base - rise);
  ctx.lineTo(innerX, base + drop);
  ctx.stroke();
}

/** True only while that side is frowning and not raising — cancels as soon as the brow lifts. */
function sideIsAngry(down, outerUp, innerUp) {
  return down >= ANGRY_BROW_THRESHOLD
    && outerUp < ANGRY_RAISE_CANCEL
    && innerUp < ANGRY_RAISE_CANCEL * 1.25;
}

function drawBrowsFromLandmarks(faceMarks, w, h, center, tilt, eyeGap, eyeSize, eyeY, radius, face) {
  if (!faceMarks?.length) return false;

  const toLocal = i => browToLocal(point(faceMarks, i, w, h), center, tilt);

  const leftBrow = LEFT_BROW_IDX.map(toLocal).filter(Boolean);
  const rightBrow = RIGHT_BROW_IDX.map(toLocal).filter(Boolean);
  const rightEyeOuter = toLocal(RIGHT_EYE_OUTER);
  const rightEyeInner = toLocal(RIGHT_EYE_INNER);
  const leftEyeOuter = toLocal(LEFT_EYE_OUTER);
  const leftEyeInner = toLocal(LEFT_EYE_INNER);

  const downL = blendshape(face, "browDownLeft");
  const downR = blendshape(face, "browDownRight");
  const outerUpL = blendshape(face, "browOuterUpLeft");
  const outerUpR = blendshape(face, "browOuterUpRight");
  const innerUp = blendshape(face, "browInnerUp");

  // Per-side angry: V only while that brow is down; raising cancels V and restores tracking.
  const angryL = sideIsAngry(downL, outerUpL, innerUp);
  const angryR = sideIsAngry(downR, outerUpR, innerUp);

  let drew = false;

  if (angryL) {
    strokeAngryVBrowSide("left", eyeGap, eyeSize, eyeY, radius, downL);
    drew = true;
  } else {
    const stickLeft = buildEyeAnchoredBrow(
      leftBrow, leftEyeOuter, leftEyeInner, eyeGap, eyeY, radius, eyeSize,
      outerUpL, innerUp, downL
    );
    if (stickLeft) {
      strokeBrowCurve(stickLeft);
      drew = true;
    }
  }

  if (angryR) {
    strokeAngryVBrowSide("right", eyeGap, eyeSize, eyeY, radius, downR);
    drew = true;
  } else {
    const stickRight = buildEyeAnchoredBrow(
      rightBrow, rightEyeOuter, rightEyeInner, -eyeGap, eyeY, radius, eyeSize,
      outerUpR, innerUp, downR
    );
    if (stickRight) {
      strokeBrowCurve(stickRight);
      drew = true;
    }
  }

  return drew;
}

function drawHead(center, radius, tilt, face, faceMarks, w, h) {
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(tilt);
  ctx.lineWidth = 5;
  ctx.strokeStyle = "#f8fafc";
  ctx.fillStyle = "#111827";
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const eyeY = -radius * 0.16;
  const eyeGap = radius * 0.36;
  const blinkL = blendshape(face, "eyeBlinkLeft");
  const blinkR = blendshape(face, "eyeBlinkRight");
  const eyeOpenL = clamp(1 - blinkL);
  const eyeOpenR = clamp(1 - blinkR);
  const eyeSize = Math.max(2.5, radius * 0.075);

  drawEye(-eyeGap, eyeY, eyeSize, eyeOpenL);
  drawEye(eyeGap, eyeY, eyeSize, eyeOpenR);

  ctx.lineWidth = Math.max(2.5, radius * 0.055);
  ctx.strokeStyle = "#f8fafc";
  const drewBrows = drawBrowsFromLandmarks(
    faceMarks, w, h, center, tilt, eyeGap, eyeSize, eyeY, radius, face
  );
  if (!drewBrows) {
    // Fallback without mesh: independent L/R blendshapes (+ angry V)
    const downL = blendshape(face, "browDownLeft");
    const downR = blendshape(face, "browDownRight");
    if (Math.max(downL, downR) >= ANGRY_BROW_THRESHOLD) {
      strokeAngryVBrows(eyeGap, eyeSize, eyeY, radius, downL, downR);
    } else {
      const innerUp = blendshape(face, "browInnerUp");
      const outerUpL = blendshape(face, "browOuterUpLeft");
      const outerUpR = blendshape(face, "browOuterUpRight");
      const yL = eyeY - radius * (0.23 + (innerUp + outerUpL) * 0.08 - downL * 0.1);
      const yR = eyeY - radius * (0.23 + (innerUp + outerUpR) * 0.08 - downR * 0.1);
      const archL = radius * (0.04 + outerUpL * 0.08 + innerUp * 0.06);
      const archR = radius * (0.04 + outerUpR * 0.08 + innerUp * 0.06);
      ctx.beginPath();
      ctx.moveTo(-eyeGap - eyeSize, yR);
      ctx.quadraticCurveTo(-eyeGap, yR - archR, -eyeGap + eyeSize, yR);
      ctx.moveTo(eyeGap - eyeSize, yL);
      ctx.quadraticCurveTo(eyeGap, yL - archL, eyeGap + eyeSize, yL);
      ctx.stroke();
    }
  }

  // Visual jaw (fallback when mic is silent)
  const JAW_OPEN_THRESHOLD = 0.08;
  const JAW_OPEN_GAIN = 2.2;
  const jawRaw = blendshape(face, "jawOpen");
  const visualJaw = jawRaw > JAW_OPEN_THRESHOLD
    ? clamp((jawRaw - JAW_OPEN_THRESHOLD) * JAW_OPEN_GAIN)
    : 0;

  const SMILE_THRESHOLD = 0.14;
  const MOUTH_OPEN_THRESHOLD = 0.04;
  const smileRaw = (
    blendshape(face, "mouthSmileLeft") + blendshape(face, "mouthSmileRight")
  ) / 2;

  const voice = sampleVoice();
  // Speaking → pitch-driven jaw; silent → visual blendshape jawOpen.
  const jawOpen = voice.speaking ? voice.audioJaw : visualJaw;
  const mouthOpen = jawOpen > MOUTH_OPEN_THRESHOLD;

  // Mutually exclusive: open jaw suppresses smile blendshapes; smile only when closed.
  const smile = mouthOpen ? 0 : smileRaw;
  const smiling = smile > SMILE_THRESHOLD;

  const mouthY = radius * 0.35;
  ctx.strokeStyle = "#f8fafc";
  ctx.fillStyle = "#f8fafc";
  ctx.lineWidth = Math.max(2.5, radius * 0.06);

  if (mouthOpen) {
    const openW = radius * (0.12 + jawOpen * 0.12);
    const openH = radius * (0.07 + jawOpen * 0.2);
    ctx.beginPath();
    ctx.ellipse(0, mouthY, openW, openH, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#111827";
    ctx.beginPath();
    ctx.ellipse(0, mouthY, openW * 0.7, openH * 0.65, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (smiling) {
    ctx.beginPath();
    ctx.moveTo(-radius * (0.22 + smile * 0.08), mouthY - radius * 0.02);
    ctx.quadraticCurveTo(0, mouthY + radius * (0.12 + smile * 0.16), radius * (0.22 + smile * 0.08), mouthY - radius * 0.02);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-radius * 0.18, mouthY);
    ctx.lineTo(radius * 0.18, mouthY);
    ctx.stroke();
  }
  ctx.restore();

  function drawEye(x, y, size, openness) {
    // Open eyes must use the light fill — head fillStyle is dark (#111827),
    // so a dark ellipse on a dark face looked like "no eye".
    ctx.lineWidth = Math.max(2.5, radius * 0.055);
    ctx.strokeStyle = "#f8fafc";
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    if (openness < 0.28) {
      ctx.moveTo(x - size * 1.2, y);
      ctx.lineTo(x + size * 1.2, y);
      ctx.stroke();
    } else {
      ctx.ellipse(x, y, size * 0.72, size * (0.8 * openness), 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

if (!isObsMode) {
  startBtn?.addEventListener("click", startCamera);
  stopBtn?.addEventListener("click", stopCamera);
  mirrorToggle?.addEventListener("change", drawAvatar);
  debugToggle?.addEventListener("change", drawAvatar);
  smoothRange?.addEventListener("input", () => {
    smooth = Number(smoothRange.value);
    if (smoothValue) smoothValue.textContent = smooth.toFixed(2);
  });
}

window.addEventListener("resize", () => {
  resizeCanvas();
  drawAvatar();
});
window.addEventListener("beforeunload", stopCamera);

// Main page: stage size ≠ window; observe the stage so the canvas tracks layout.
if (!isObsMode && typeof ResizeObserver !== "undefined") {
  const stageEl = document.querySelector(".stage") || canvas;
  const roMain = new ResizeObserver(() => {
    resizeCanvas();
    if (running) drawAvatar();
  });
  roMain.observe(stageEl);
}

// OBS page: wait for layout, then auto-start if allowed; else show permission button.
if (isObsMode) {
  obsPermBtn?.addEventListener("click", () => {
    startCamera();
  });

  const bootObs = async () => {
    setObsDebug("boot OBS…");
    await new Promise(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
    resizeCanvas();
    for (let i = 0; i < 40 && canvas.clientWidth < 2; i++) {
      await new Promise(r => setTimeout(r, 25));
      resizeCanvas();
    }
    const ro = new ResizeObserver(() => {
      resizeCanvas();
      if (running) drawAvatar();
    });
    ro.observe(document.querySelector(".obs-stage") || canvas);

    const perm = await getMediaPermissionState();
    setObsDebug(`permissions API: ${perm}`);
    if (perm === "granted") {
      setObsPermissionUi({ showButton: false, message: "Iniciando…" });
      await startCamera();
      return;
    }

    // Not granted yet (or unknown): show the button. Still try auto-start once;
    // browsers that allow it without a click will hide the button on success.
    setObsPermissionUi({
      showButton: true,
      message: perm === "denied"
        ? `Acesso bloqueado. ${OBS_CEF_HINT}`
        : `Clique para permitir câmera e microfone. No OBS CEF: ${OBS_CEF_HINT}`
    });
    if (perm !== "denied") {
      await startCamera();
    }
  };
  bootObs();
}
