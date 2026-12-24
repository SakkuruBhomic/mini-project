// api/stt.js — Vercel serverless proxy for Sarvam AI Saaras v3 Speech-to-Text (verbatim mode)

import {
  SARVAM_BASE_URL,
  applyCorsHeaders,
  extractSarvamError,
  fetchWithTimeout,
  getSarvamApiKey,
  parseJsonBody,
  parseResponseJsonSafe,
} from "../lib/sarvam.js";

const STT_URL = `${SARVAM_BASE_URL}/speech-to-text`;
const STT_TIMEOUT_MS = 20_000;
const MAX_AUDIO_BYTES = 4.5 * 1024 * 1024;
const MIN_AUDIO_BYTES = 100;

const MIME_TO_EXT = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/mp4": "mp4",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/aac": "aac",
  "audio/flac": "flac",
};

function normalizeAudioMime(rawMime) {
  const base = String(rawMime || "audio/webm")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (MIME_TO_EXT[base]) {
    return { mime: base, ext: MIME_TO_EXT[base] };
  }
  return { mime: "audio/webm", ext: "webm" };
}

export default async function handler(req, res) {
  applyCorsHeaders(res, "POST, OPTIONS");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed." });
  }

  let apiKey;
  let body;
  try {
    apiKey = getSarvamApiKey();
    body = await parseJsonBody(req);
  } catch (err) {
    return res
      .status(err?.status || 400)
      .json({ success: false, error: err?.message || "Invalid request." });
  }

  const audioBase64 = typeof body?.audioBase64 === "string" ? body.audioBase64.trim() : "";
  if (!audioBase64) {
    return res.status(400).json({ success: false, error: "No audio recording provided." });
  }

  const cleanedBase64 = audioBase64.replace(/^data:[^;]+;base64,/, "");
  const audioBuffer = Buffer.from(cleanedBase64, "base64");

  if (audioBuffer.length < MIN_AUDIO_BYTES) {
    return res.status(400).json({
      success: false,
      error: "Recording was too short or silent. Please speak again.",
    });
  }
  if (audioBuffer.length > MAX_AUDIO_BYTES) {
    return res.status(413).json({
      success: false,
      error: "Recording is too large. Please keep it under 15 seconds.",
    });
  }

  const { mime, ext } = normalizeAudioMime(body?.mimeType);
  const languageCode =
    typeof body?.languageCode === "string" && body.languageCode.trim()
      ? body.languageCode.trim()
      : "en-IN";

  const form = new FormData();
  form.append("file", new Blob([audioBuffer], { type: mime }), `recording.${ext}`);
  form.append("model", "saaras:v3");
  form.append("mode", "verbatim");
  form.append("language_code", languageCode);

  try {
    const upstreamRes = await fetchWithTimeout(
      STT_URL,
      {
        method: "POST",
        headers: {
          "api-subscription-key": apiKey,
        },
        body: form,
      },
      STT_TIMEOUT_MS
    );

    const payload = await parseResponseJsonSafe(upstreamRes);

    if (!upstreamRes.ok) {
      if (upstreamRes.status === 401 || upstreamRes.status === 403) {
        return res.status(502).json({
          success: false,
          error: "Speech recognition authentication failed. Check SARVAM_API_KEY.",
        });
      }
      if (upstreamRes.status === 429) {
        return res.status(429).json({
          success: false,
          error: "Speech recognition is busy. Please wait a moment and retry.",
        });
      }
      const statusOut = upstreamRes.status >= 500 ? 502 : upstreamRes.status;
      return res.status(statusOut).json({
        success: false,
        error: extractSarvamError(payload, "Could not transcribe audio."),
      });
    }

    return res.status(200).json({
      success: true,
      transcript: typeof payload?.transcript === "string" ? payload.transcript : "",
      languageCode: payload?.language_code ?? null,
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      return res.status(504).json({
        success: false,
        error: "Speech recognition timed out. Please try again.",
      });
    }
    return res.status(502).json({
      success: false,
      error: "Could not reach speech recognition service.",
    });
  }
}
