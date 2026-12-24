// public/voice/voice.js — Voice-driven attendance lookup flow (/voice)

import { normalizeRollNumber } from "./normalizeRollNumber.js";

const THEME_STORAGE_KEY = "vignan_theme_preference";
const MAX_RECORD_MS = 15_000;
const VOICE_CONFIRM_MS = 4_500;
const STT_TIMEOUT_MS = 22_000;
const TTS_TIMEOUT_MS = 16_000;
const ATTENDANCE_TIMEOUT_MS = 28_000;
const SAFE_THRESHOLD = 75.0;
const WARNING_THRESHOLD = 65.0;

// ── DOM Elements ─────────────────────────────────────────────────────────────
const statusBanner = document.getElementById("statusBanner");
const statusTitle = document.getElementById("statusTitle");
const statusMessage = document.getElementById("statusMessage");
const replayAudioBtn = document.getElementById("replayAudioBtn");

const micRingWrap = document.getElementById("micRingWrap");
const micBtn = document.getElementById("micBtn");
const micCaption = document.getElementById("micCaption");
const micSubcaption = document.getElementById("micSubcaption");
const audioMeter = document.getElementById("audioMeter");
const meterBars = Array.from(audioMeter.querySelectorAll(".meter-bar"));

const confirmPanel = document.getElementById("confirmPanel");
const confirmTranscriptText = document.getElementById("confirmTranscriptText");
const confirmRollText = document.getElementById("confirmRollText");
const confirmYesBtn = document.getElementById("confirmYesBtn");
const confirmNoBtn = document.getElementById("confirmNoBtn");
const voiceReplyBtn = document.getElementById("voiceReplyBtn");

const candidatesPanel = document.getElementById("candidatesPanel");
const lowConfBadge = document.getElementById("lowConfBadge");
const lowConfTranscriptText = document.getElementById("lowConfTranscriptText");
const lowConfReason = document.getElementById("lowConfReason");
const candidateList = document.getElementById("candidateList");
const lowConfRetryBtn = document.getElementById("lowConfRetryBtn");

const resultPanel = document.getElementById("resultPanel");
const resultName = document.getElementById("resultName");
const resultRoll = document.getElementById("resultRoll");
const resultPct = document.getElementById("resultPct");
const resultAttended = document.getElementById("resultAttended");
const resultHeld = document.getElementById("resultHeld");
const resultSpokenLine = document.getElementById("resultSpokenLine");
const resultSpeakAgainBtn = document.getElementById("resultSpeakAgainBtn");
const resultNewVoiceBtn = document.getElementById("resultNewVoiceBtn");

const errorRetryPanel = document.getElementById("errorRetryPanel");
const retryLookupBtn = document.getElementById("retryLookupBtn");
const retryRecordBtn = document.getElementById("retryRecordBtn");

const toggleManualBtn = document.getElementById("toggleManualBtn");
const manualForm = document.getElementById("manualForm");
const manualRollInput = document.getElementById("manualRollInput");
const manualSubmitBtn = document.getElementById("manualSubmitBtn");

// ── State ────────────────────────────────────────────────────────────────────
let state = "idle"; // idle | recording | transcribing | confirming | voice_confirm | low_conf | fetching | result | error
let pendingRoll = null;
let lastFailedRoll = null;
let lastSpokenText = "";
let speakGeneration = 0;

let mediaStream = null;
let mediaRecorder = null;
let recordChunks = [];
let recordTimer = null;
let maxRecordTimer = null;
let recordStartedAt = 0;
let recordMode = "roll"; // "roll" | "confirm"
let audioCtx = null;
let meterRaf = null;
let abortCurrentFetch = null;
let cancelRecordingFlag = false;

// Reusable audio element for Sarvam Bulbul WAV playback
const ttsAudio = new Audio();
let activeAudioUrl = null;
let audioUnlocked = false;

// ── Theme Setup ──────────────────────────────────────────────────────────────
function initTheme() {
  const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
  const systemDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  setTheme(savedTheme || (systemDark ? "dark" : "light"), false);

  document.getElementById("themeToggleBtn").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    setTheme(current === "dark" ? "light" : "dark", true);
  });
}

function setTheme(theme, persist = true) {
  document.documentElement.setAttribute("data-theme", theme);
  const sun = document.getElementById("themeIconSun");
  const moon = document.getElementById("themeIconMoon");
  if (theme === "dark") {
    sun.style.display = "block";
    moon.style.display = "none";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#05080F");
  } else {
    sun.style.display = "none";
    moon.style.display = "block";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#F8FAFC");
  }
  if (persist) localStorage.setItem(THEME_STORAGE_KEY, theme);
}

// ── UI Helpers ───────────────────────────────────────────────────────────────
function unlockAudioPlayback() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  try {
    // Silent 1-sample WAV primes HTMLAudioElement on user gesture for mobile/Safari
    ttsAudio.src =
      "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
    const p = ttsAudio.play();
    if (p && typeof p.then === "function") {
      p.then(() => ttsAudio.pause()).catch(() => { });
    }
  } catch (_) { }
}

function setBanner(tone, title, message, showReplay = false) {
  statusBanner.classList.remove("is-error", "is-warn", "is-safe");
  if (tone === "error") statusBanner.classList.add("is-error");
  else if (tone === "warn") statusBanner.classList.add("is-warn");
  else if (tone === "safe") statusBanner.classList.add("is-safe");

  statusTitle.textContent = title;
  statusMessage.textContent = message;
  replayAudioBtn.classList.toggle("hidden", !showReplay || !lastSpokenText);
}

function hideAllPanels() {
  confirmPanel.classList.add("hidden");
  candidatesPanel.classList.add("hidden");
  resultPanel.classList.add("hidden");
  errorRetryPanel.classList.add("hidden");
}

function openManualFallback(prefill = "") {
  manualForm.classList.remove("hidden");
  toggleManualBtn.setAttribute("aria-expanded", "true");
  toggleManualBtn.textContent = "Hide Manual";
  if (prefill) manualRollInput.value = prefill;
}

function setMicVisual(mode, caption, subcaption) {
  micRingWrap.classList.remove("is-recording", "is-speaking");
  micBtn.classList.remove("is-recording", "is-busy");
  audioMeter.classList.remove("active", "is-recording");

  if (mode === "recording") {
    micRingWrap.classList.add("is-recording");
    micBtn.classList.add("is-recording");
    micBtn.disabled = false;
    micBtn.setAttribute("aria-label", "Stop recording");
    audioMeter.classList.add("active", "is-recording");
  } else if (mode === "busy") {
    micBtn.classList.add("is-busy");
    micBtn.disabled = true;
    micBtn.setAttribute("aria-label", "Processing voice request");
  } else if (mode === "speaking") {
    micRingWrap.classList.add("is-speaking");
    micBtn.disabled = false;
    micBtn.setAttribute("aria-label", "Start recording roll number");
  } else {
    micBtn.disabled = false;
    micBtn.setAttribute("aria-label", "Start recording roll number");
  }

  micCaption.textContent = caption;
  micSubcaption.textContent = subcaption;
  if (mode !== "recording") resetMeterBars();
}

function resetMeterBars() {
  for (const bar of meterBars) bar.style.height = "6px";
}

function formatRollForSpeech(roll) {
  return String(roll || "")
    .trim()
    .split("")
    .join(" ");
}

function isAffirmativeReply(text) {
  const t = String(text || "").toLowerCase().trim();
  if (!t) return false;
  if (isNegativeReply(t)) return false;
  return /\b(yes|yeah|yep|yup|correct|right|confirm|confirmed|sure|ok|okay|haan|ha|proceed|check)\b/.test(t);
}

function isNegativeReply(text) {
  const t = String(text || "").toLowerCase().trim();
  if (!t) return false;
  return /\b(no|nope|nah|wrong|incorrect|try\s*again|retry|again|repeat|cancel|re-?record|nahi)\b/.test(t);
}

// ── Fetch Helper with Timeout ────────────────────────────────────────────────
async function fetchJsonWithTimeout(url, options, timeoutMs, timeoutMessage) {
  const controller = new AbortController();
  abortCurrentFetch = controller;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    if (err?.name === "AbortError") {
      throw { isTimeout: true, message: timeoutMessage };
    }
    throw { isNetwork: true, message: "Network failure. Please check your internet connection and try again." };
  } finally {
    clearTimeout(timer);
    if (abortCurrentFetch === controller) abortCurrentFetch = null;
  }
}

// ── Speech Output: Sarvam AI Bulbul TTS + Browser Speech Fallback ────────────
function stopSpeaking() {
  speakGeneration++;
  try {
    ttsAudio.pause();
    ttsAudio.removeAttribute("src");
    ttsAudio.load();
  } catch (_) { }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  if ("speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch (_) { }
  }
}

function speakWithBrowserFallback(text, gen) {
  return new Promise(resolve => {
    if (gen !== speakGeneration || !("speechSynthesis" in window)) {
      resolve(false);
      return;
    }
    try {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "en-IN";
      utter.rate = 0.96;
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        resolve(ok);
      };
      utter.onend = () => finish(true);
      utter.onerror = () => finish(false);
      setTimeout(() => finish(false), Math.max(4000, text.length * 95));
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
    } catch {
      resolve(false);
    }
  });
}

function base64ToBlob(base64, mimeType) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function playAudioUrl(url, gen) {
  return new Promise((resolve, reject) => {
    if (gen !== speakGeneration) return resolve(false);

    const onEnded = () => {
      cleanup();
      resolve(true);
    };
    const onError = () => {
      cleanup();
      reject(new Error("Audio playback failed."));
    };
    const cleanup = () => {
      ttsAudio.removeEventListener("ended", onEnded);
      ttsAudio.removeEventListener("error", onError);
    };

    ttsAudio.addEventListener("ended", onEnded);
    ttsAudio.addEventListener("error", onError);
    ttsAudio.src = url;
    const playPromise = ttsAudio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(err => {
        cleanup();
        reject(err);
      });
    }
  });
}

async function speakText(text) {
  const cleanText = String(text || "").trim();
  if (!cleanText) return false;

  stopSpeaking();
  const gen = speakGeneration;
  lastSpokenText = cleanText;
  replayAudioBtn.classList.remove("hidden");

  if (!navigator.onLine) {
    return await speakWithBrowserFallback(cleanText, gen);
  }

  try {
    const res = await fetchJsonWithTimeout(
      "/api/tts",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: cleanText, languageCode: "en-IN" }),
      },
      TTS_TIMEOUT_MS,
      "Voice synthesis timed out."
    );

    if (gen !== speakGeneration) return false;

    if (!res.ok || !res.data?.success || !res.data?.audioBase64) {
      return await speakWithBrowserFallback(cleanText, gen);
    }

    const blob = base64ToBlob(res.data.audioBase64, res.data.mimeType || "audio/wav");
    if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = URL.createObjectURL(blob);

    await playAudioUrl(activeAudioUrl, gen);
    return true;
  } catch (_) {
    if (gen !== speakGeneration) return false;
    return await speakWithBrowserFallback(cleanText, gen);
  }
}

async function reportError(title, message, { showManual = false, showRetry = false } = {}) {
  state = "error";
  setMicVisual("idle", "Tap to Speak", "Try speaking your roll number again");
  setBanner("error", title, message, true);
  if (showManual) openManualFallback();
  if (showRetry) errorRetryPanel.classList.remove("hidden");
  await speakText(message);
}

// ── Audio Recording & Level Meter ────────────────────────────────────────────
function pickSupportedMimeType() {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
}

function startLevelVisualizer(stream) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    audioCtx = new AudioCtx();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 32;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);
    const draw = () => {
      if (!audioCtx || (state !== "recording" && state !== "voice_confirm")) return;
      analyser.getByteFrequencyData(data);
      meterBars.forEach((bar, i) => {
        const val = data[i % data.length] || 0;
        const h = Math.max(6, Math.min(26, Math.round((val / 255) * 26)));
        bar.style.height = `${h}px`;
      });
      meterRaf = requestAnimationFrame(draw);
    };
    meterRaf = requestAnimationFrame(draw);
  } catch (_) { }
}

function cleanupRecordingResources() {
  if (recordTimer) {
    clearInterval(recordTimer);
    recordTimer = null;
  }
  if (maxRecordTimer) {
    clearTimeout(maxRecordTimer);
    maxRecordTimer = null;
  }
  if (meterRaf) {
    cancelAnimationFrame(meterRaf);
    meterRaf = null;
  }
  if (audioCtx) {
    try { audioCtx.close(); } catch (_) { }
    audioCtx = null;
  }
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) track.stop();
    mediaStream = null;
  }
  resetMeterBars();
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || "");
      const idx = res.indexOf(",");
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error("Could not read audio recording."));
    reader.readAsDataURL(blob);
  });
}

async function startRecording(mode = "roll") {
  unlockAudioPlayback();
  stopSpeaking();

  if (!navigator.onLine) {
    await reportError(
      "You Are Offline",
      "No internet connection detected. Reconnect to use voice lookup.",
      { showManual: true }
    );
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    await reportError(
      "Microphone Unavailable",
      "Voice recording is not supported in this browser. Please type your roll number below.",
      { showManual: true }
    );
    return;
  }

  recordMode = mode;
  cancelRecordingFlag = false;
  if (mode === "roll") {
    hideAllPanels();
    lastFailedRoll = null;
  }

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (err) {
    const name = err?.name || "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
      await reportError(
        "Microphone Permission Denied",
        "Microphone permission was denied. Allow mic access in browser settings or enter your roll number manually.",
        { showManual: true }
      );
      return;
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      await reportError(
        "No Microphone Found",
        "No microphone was detected on this device. Please type your roll number below.",
        { showManual: true }
      );
      return;
    }
    await reportError(
      "Microphone Error",
      "Could not access your microphone. Please try again or enter your roll number manually.",
      { showManual: true }
    );
    return;
  }

  const mimeType = pickSupportedMimeType();
  try {
    mediaRecorder = mimeType
      ? new MediaRecorder(mediaStream, { mimeType })
      : new MediaRecorder(mediaStream);
  } catch (_) {
    cleanupRecordingResources();
    await reportError(
      "Recorder Error",
      "Could not start audio recording. Please type your roll number below.",
      { showManual: true }
    );
    return;
  }

  recordChunks = [];
  recordStartedAt = Date.now();
  state = mode === "confirm" ? "voice_confirm" : "recording";

  const maxMs = mode === "confirm" ? VOICE_CONFIRM_MS : MAX_RECORD_MS;
  setMicVisual(
    "recording",
    mode === "confirm" ? "Listening for Yes or No…" : "Listening… Tap to Stop",
    mode === "confirm"
      ? 'Say "Yes" or "No, try again"'
      : "Speak your roll number clearly (00:00)"
  );
  if (mode === "confirm") {
    voiceReplyBtn.textContent = "Stop Listening";
  }
  setBanner(
    "warn",
    mode === "confirm" ? "Listening for Reply" : "Recording Audio",
    mode === "confirm"
      ? 'Say "Yes" to check attendance, or "No, try again" to re-record.'
      : "Speak your roll number clearly, then tap the microphone again to stop."
  );

  startLevelVisualizer(mediaStream);

  recordTimer = setInterval(() => {
    const secs = Math.floor((Date.now() - recordStartedAt) / 1000);
    const mm = String(Math.floor(secs / 60)).padStart(2, "0");
    const ss = String(secs % 60).padStart(2, "0");
    if (mode === "roll") {
      micSubcaption.textContent = `Recording (${mm}:${ss} / 00:15) — Tap mic to stop`;
    } else {
      micSubcaption.textContent = `Listening (${mm}:${ss}) — Say "Yes" or "No, try again"`;
    }
  }, 250);

  maxRecordTimer = setTimeout(() => {
    stopRecording(false);
  }, maxMs);

  mediaRecorder.ondataavailable = event => {
    if (event.data && event.data.size > 0) {
      recordChunks.push(event.data);
    }
  };

  mediaRecorder.onerror = async () => {
    cleanupRecordingResources();
    if (!cancelRecordingFlag) {
      await reportError(
        "Recording Failed",
        "Audio capture encountered an error. Please try again.",
        { showManual: true }
      );
    }
  };

  mediaRecorder.onstop = async () => {
    const durationMs = Date.now() - recordStartedAt;
    const recMime = mediaRecorder?.mimeType || mimeType || "audio/webm";
    const blob = new Blob(recordChunks, { type: recMime });
    cleanupRecordingResources();

    voiceReplyBtn.textContent = "Speak Yes / No";

    if (cancelRecordingFlag) return;

    if (durationMs < 250 || blob.size < 200) {
      if (mode === "confirm") {
        state = "confirming";
        setMicVisual("idle", "Tap to Speak", "Or confirm with Yes / No buttons below");
        setBanner("default", "Confirm Roll Number", `Did you say ${pendingRoll}? Tap Yes or No, or click Speak Yes / No.`);
        return;
      }
      await reportError(
        "Recording Too Short",
        "Recording was too short or silent. Tap the microphone and speak your roll number clearly.",
        { showManual: false }
      );
      return;
    }

    await handleRecordedBlob(blob, recMime, mode);
  };

  mediaRecorder.start(250);
}

function stopRecording(cancel = false) {
  cancelRecordingFlag = cancel;
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    try {
      mediaRecorder.stop();
    } catch (_) {
      cleanupRecordingResources();
    }
  } else {
    cleanupRecordingResources();
  }
}

// ── STT Processing & Normalization ───────────────────────────────────────────
async function handleRecordedBlob(blob, mimeType, mode) {
  state = "transcribing";
  setMicVisual("busy", "Transcribing…", "Sending audio to Sarvam AI Saaras v3");
  setBanner("default", "Transcribing Speech", "Converting your voice into text via Sarvam AI Saaras v3 (verbatim)…");

  let audioBase64;
  try {
    audioBase64 = await blobToBase64(blob);
  } catch (_) {
    await reportError("Audio Error", "Could not process recorded audio. Please try again.", { showManual: true });
    return;
  }

  let res;
  try {
    res = await fetchJsonWithTimeout(
      "/api/stt",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioBase64,
          mimeType,
          languageCode: "en-IN",
        }),
      },
      STT_TIMEOUT_MS,
      "Speech recognition timed out. Please try again."
    );
  } catch (err) {
    if (mode === "confirm") {
      state = "confirming";
      setMicVisual("idle", "Tap to Speak", "Use Yes / No buttons below");
      setBanner("error", "Voice Reply Failed", err.message, true);
      await speakText(err.message);
      return;
    }
    await reportError(
      err.isTimeout ? "Speech Recognition Timeout" : "Network Failure",
      err.message,
      { showManual: true }
    );
    return;
  }

  if (!res.ok || !res.data?.success) {
    const msg = res.data?.error || "Speech recognition failed. Please try again.";
    const title = res.status === 504 ? "Speech Recognition Timeout" : "Speech Recognition Error";
    if (mode === "confirm") {
      state = "confirming";
      setMicVisual("idle", "Tap to Speak", "Use Yes / No buttons below");
      setBanner("error", title, msg, true);
      await speakText(msg);
      return;
    }
    await reportError(title, msg, { showManual: true });
    return;
  }

  const transcript = String(res.data.transcript || "").trim();

  if (mode === "confirm") {
    await handleConfirmationVoiceTranscript(transcript);
    return;
  }

  await handleRollTranscript(transcript);
}

const ROLL_LAYOUT_PATTERN = /^\d{2}[A-Z]\d{2}[A-Z]\d{2}[A-Z0-9]{2}$/;

function describeLowConfidence(rollNumber, list) {
  if (rollNumber && list.length === 1) {
    return {
      badge: "Low Confidence • Auto-Repaired",
      reason:
        "An ambiguous letter or digit in a fixed roll slot was repaired (e.g. B→3, 8→A, I→1). Confirm the suggestion below, re-record, or edit manually.",
      isPartialOnly: false,
    };
  }
  if (list.length > 1) {
    return {
      badge: `Low Confidence • ${list.length} Candidates`,
      reason: `Ambiguous spoken characters produced ${list.length} possible roll numbers. Pick one below, re-record, or edit manually.`,
      isPartialOnly: false,
    };
  }
  if (list.length === 1) {
    const only = list[0];
    if (ROLL_LAYOUT_PATTERN.test(only)) {
      return {
        badge: "Low Confidence • Uncertain Capture",
        reason:
          "Extra or unclear words were heard alongside this 10-character roll number. Tap it below to check attendance, re-record, or edit manually.",
        isPartialOnly: false,
      };
    }
    const detail =
      only.length !== 10
        ? `Captured ${only.length} of 10 characters (${only}).`
        : `Captured "${only}", which does not match the 10-character roll layout (e.g. 26L31A05DJ).`;
    return {
      badge: "Low Confidence • Incomplete / Format Check",
      reason: `${detail} Finish editing it below, re-record, or tap it to try as-is.`,
      isPartialOnly: true,
    };
  }
  return {
    badge: "Low Confidence • No Match",
    reason:
      "No digits or recognizable roll number were detected in what was heard. Re-record or enter your roll number manually below.",
    isPartialOnly: false,
  };
}

async function handleRollTranscript(transcript) {
  const normalized = normalizeRollNumber(transcript);
  const { rollNumber, confidence, candidates } = normalized;
  const list = Array.isArray(candidates) ? candidates.filter(Boolean) : [];

  hideAllPanels();

  if (confidence === "high" && rollNumber) {
    state = "confirming";
    pendingRoll = rollNumber;
    confirmTranscriptText.textContent = transcript || "(empty)";
    confirmRollText.textContent = rollNumber;
    confirmPanel.classList.remove("hidden");
    setMicVisual("speaking", "Confirm Roll Number", "Say Yes / No, or tap a button");

    const visualPrompt = `Did you say ${rollNumber}?`;
    const spokenPrompt = `Did you say ${formatRollForSpeech(rollNumber)}?`;
    setBanner("default", "Confirm Roll Number", visualPrompt, true);

    await speakText(spokenPrompt);
    return;
  }

  // Low confidence or null rollNumber
  state = "low_conf";
  pendingRoll = null;
  lowConfTranscriptText.textContent = transcript || "(nothing heard)";
  candidateList.innerHTML = "";

  const { badge, reason, isPartialOnly } = describeLowConfidence(rollNumber, list);
  lowConfBadge.textContent = badge;
  lowConfReason.textContent = reason;

  if (list.length > 0) {
    list.forEach(cand => {
      const btn = document.createElement("button");
      btn.type = "button";
      const validFormat = ROLL_LAYOUT_PATTERN.test(cand);
      btn.className = `candidate-chip tabular-nums${validFormat ? "" : " candidate-chip-partial"}`;
      btn.textContent = cand;
      btn.title = validFormat
        ? `Check attendance for ${cand}`
        : `Incomplete or non-standard format (${cand}) — click to try anyway`;
      btn.addEventListener("click", () => {
        unlockAudioPlayback();
        lookupAndSpeakAttendance(cand);
      });
      candidateList.appendChild(btn);
    });

    candidateList.classList.remove("hidden");
    openManualFallback(list[0]);
    candidatesPanel.classList.remove("hidden");
    setMicVisual(
      "idle",
      "Tap to Re-record",
      isPartialOnly ? "Or finish editing the roll number below" : "Or pick a candidate below"
    );

    const spokenCands = list.slice(0, 4).map(formatRollForSpeech).join(", or ");
    if (isPartialOnly) {
      setBanner(
        "warn",
        "Incomplete or Uncertain Reading",
        `Best reading: ${list[0]}. Re-record, edit below, or tap the candidate to try anyway.`,
        true
      );
      await speakText(
        `I caught ${spokenCands}, which looks incomplete or uncertain. Please re-record or finish typing your roll number below.`
      );
    } else {
      setBanner(
        "warn",
        "Needs Clarification",
        `Did you mean ${list.slice(0, 4).join(", or ")}? Pick one below, re-record, or edit manually.`,
        true
      );
      await speakText(
        `I was not fully sure. Did you mean ${spokenCands}? Tap an option, re-record, or type your roll number.`
      );
    }
    return;
  }

  // No candidates at all
  candidateList.classList.add("hidden");
  openManualFallback("");
  candidatesPanel.classList.remove("hidden");
  setMicVisual("idle", "Tap to Try Again", "Or type your roll number below");
  const msg =
    "I could not recognize a roll number from that recording. Please try speaking again or type your roll number below.";
  setBanner("warn", "Could Not Recognize Roll Number", msg, true);
  await speakText(msg);
}

async function handleConfirmationVoiceTranscript(transcript) {
  if (isAffirmativeReply(transcript)) {
    if (pendingRoll) {
      await lookupAndSpeakAttendance(pendingRoll);
      return;
    }
  }

  if (isNegativeReply(transcript)) {
    pendingRoll = null;
    hideAllPanels();
    state = "idle";
    setMicVisual("idle", "Tap to Speak", "Speak your roll number clearly");
    setBanner("default", "Try Again", "Okay, tap the microphone and speak your roll number again.", true);
    await speakText("Okay, please tap the microphone and try again.");
    return;
  }

  state = "confirming";
  setMicVisual("idle", "Tap to Speak", "Or use Yes / No buttons below");
  const msg = transcript
    ? `I heard "${transcript}". Please tap Yes to check ${pendingRoll}, or No to try again.`
    : `I didn't hear Yes or No. Tap Yes to check ${pendingRoll}, or No to try again.`;
  setBanner("warn", "Confirmation Needed", msg, true);
  await speakText(msg);
}

// ── Attendance Lookup & Spoken Summary ───────────────────────────────────────
async function lookupAndSpeakAttendance(rawRoll) {
  const roll = String(rawRoll || "").trim().toUpperCase();
  if (!roll) {
    await reportError("Invalid Roll Number", "Please provide a roll number first.", { showManual: true });
    return;
  }

  stopSpeaking();
  hideAllPanels();
  state = "fetching";
  lastFailedRoll = null;
  setMicVisual("busy", "Fetching Attendance…", `Looking up ${roll} on VIIT portal`);
  setBanner("default", "Fetching Attendance", `Checking live attendance for ${roll}…`);

  let res;
  try {
    res = await fetchJsonWithTimeout(
      `/api/attendance?roll=${encodeURIComponent(roll)}`,
      { method: "GET" },
      ATTENDANCE_TIMEOUT_MS,
      "The college portal timed out. Please try again."
    );
  } catch (err) {
    lastFailedRoll = roll;
    await reportError(
      err.isTimeout ? "Portal Timed Out" : "Network Failure",
      err.message,
      { showManual: true, showRetry: true }
    );
    return;
  }

  if (!res.ok || !res.data?.success) {
    lastFailedRoll = roll;
    const errMsg = res.data?.error || "Could not retrieve attendance right now.";
    const title = res.status === 504 ? "Portal Timed Out" : "Lookup Failed";
    await reportError(title, errMsg, { showManual: true, showRetry: true });
    return;
  }

  const { name, percentage, periodsAttended, periodsHeld } = res.data;
  const pctNum = Number(percentage);
  const pctDisplay = Number.isFinite(pctNum) ? `${pctNum}%` : "0%";
  const pctSpoken = Number.isFinite(pctNum) ? String(pctNum) : "0";
  const displayName = name || roll;
  const spokenSummary = `Hi ${displayName}, your attendance is ${pctSpoken} percent.`;

  state = "result";
  resultName.textContent = displayName;
  resultRoll.textContent = roll;
  resultPct.textContent = pctDisplay;
  resultPct.classList.remove("text-safe", "text-warn", "text-crit");
  if (pctNum >= SAFE_THRESHOLD) resultPct.classList.add("text-safe");
  else if (pctNum >= WARNING_THRESHOLD) resultPct.classList.add("text-warn");
  else resultPct.classList.add("text-crit");

  resultAttended.textContent = String(periodsAttended ?? 0);
  resultHeld.textContent = String(periodsHeld ?? 0);
  resultSpokenLine.textContent = spokenSummary;
  resultPanel.classList.remove("hidden");

  setMicVisual("speaking", "Speaking Result", "Tap mic anytime for another roll number");
  setBanner("safe", "Attendance Ready", spokenSummary, true);

  await speakText(spokenSummary);
  if (state === "result") {
    setMicVisual("idle", "Tap to Check Another", "Speak another roll number anytime");
  }
}

// ── Event Wiring ─────────────────────────────────────────────────────────────
function setupEvents() {
  micBtn.addEventListener("click", () => {
    unlockAudioPlayback();
    if (state === "recording" || state === "voice_confirm") {
      stopRecording(false);
    } else if (state !== "transcribing" && state !== "fetching") {
      startRecording("roll");
    }
  });

  confirmYesBtn.addEventListener("click", () => {
    unlockAudioPlayback();
    if (state === "voice_confirm") stopRecording(true);
    if (pendingRoll) lookupAndSpeakAttendance(pendingRoll);
  });

  confirmNoBtn.addEventListener("click", async () => {
    unlockAudioPlayback();
    if (state === "voice_confirm") stopRecording(true);
    stopSpeaking();
    pendingRoll = null;
    hideAllPanels();
    state = "idle";
    setMicVisual("idle", "Tap to Speak", "Speak your roll number clearly");
    setBanner("default", "Ready", "Tap the microphone and speak your roll number again.");
  });

  voiceReplyBtn.addEventListener("click", () => {
    if (state === "voice_confirm") {
      stopRecording(false);
    } else {
      startRecording("confirm");
    }
  });

  lowConfRetryBtn.addEventListener("click", () => {
    startRecording("roll");
  });

  replayAudioBtn.addEventListener("click", () => {
    unlockAudioPlayback();
    if (lastSpokenText) speakText(lastSpokenText);
  });

  resultSpeakAgainBtn.addEventListener("click", () => {
    unlockAudioPlayback();
    if (resultSpokenLine.textContent && resultSpokenLine.textContent !== "—") {
      speakText(resultSpokenLine.textContent);
    }
  });

  resultNewVoiceBtn.addEventListener("click", () => {
    startRecording("roll");
  });

  retryLookupBtn.addEventListener("click", () => {
    unlockAudioPlayback();
    const roll = lastFailedRoll || manualRollInput.value.trim().toUpperCase();
    if (roll) lookupAndSpeakAttendance(roll);
  });

  retryRecordBtn.addEventListener("click", () => {
    startRecording("roll");
  });

  toggleManualBtn.addEventListener("click", () => {
    const isHidden = manualForm.classList.contains("hidden");
    manualForm.classList.toggle("hidden", !isHidden);
    toggleManualBtn.setAttribute("aria-expanded", String(isHidden));
    toggleManualBtn.textContent = isHidden ? "Hide Manual" : "Type Roll Number";
    if (isHidden) manualRollInput.focus();
  });

  manualForm.addEventListener("submit", e => {
    e.preventDefault();
    unlockAudioPlayback();
    if (state === "voice_confirm" || state === "recording") {
      stopRecording(true);
    }
    const roll = manualRollInput.value.trim().toUpperCase();
    if (!/^[A-Z0-9-]{4,20}$/i.test(roll)) {
      reportError("Invalid Roll Number", "Please enter a valid roll number such as 26L31A05DJ.", { showManual: true });
      return;
    }
    lookupAndSpeakAttendance(roll);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  setupEvents();
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("/sw.js").catch(() => { });
  }
});
