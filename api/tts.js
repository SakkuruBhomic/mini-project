// api/tts.js — Vercel serverless proxy for Sarvam AI Bulbul Text-to-Speech

import {
  SARVAM_BASE_URL,
  applyCorsHeaders,
  extractSarvamError,
  fetchWithTimeout,
  getSarvamApiKey,
  parseJsonBody,
  parseResponseJsonSafe,
} from "../lib/sarvam.js";

const TTS_URL = `${SARVAM_BASE_URL}/text-to-speech`;
const TTS_TIMEOUT_MS = 15_000;
const MAX_TTS_CHARS = 2500;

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
    body = await parseJsonBody(req, 64 * 1024);
  } catch (err) {
    return res
      .status(err?.status || 400)
      .json({ success: false, error: err?.message || "Invalid request." });
  }

  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) {
    return res.status(400).json({ success: false, error: "Text is required for speech." });
  }
  if (text.length > MAX_TTS_CHARS) {
    return res.status(400).json({
      success: false,
      error: `Text exceeds maximum length of ${MAX_TTS_CHARS} characters.`,
    });
  }

  const languageCode =
    typeof body?.languageCode === "string" && body.languageCode.trim()
      ? body.languageCode.trim()
      : "en-IN";
  const speaker =
    (typeof body?.speaker === "string" && body.speaker.trim()) ||
    (process.env.SARVAM_TTS_SPEAKER || "shubh").trim();

  try {
    const upstreamRes = await fetchWithTimeout(
      TTS_URL,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "api-subscription-key": apiKey,
        },
        body: JSON.stringify({
          text,
          language_code: languageCode,
          model: "bulbul:v3",
          speaker,
          speech_sample_rate: 22050,
          output_audio_codec: "wav",
          enable_preprocessing: true,
        }),
      },
      TTS_TIMEOUT_MS
    );

    const payload = await parseResponseJsonSafe(upstreamRes);

    if (!upstreamRes.ok) {
      if (upstreamRes.status === 401 || upstreamRes.status === 403) {
        return res.status(502).json({
          success: false,
          error: "Voice synthesis authentication failed. Check SARVAM_API_KEY.",
        });
      }
      if (upstreamRes.status === 429) {
        return res.status(429).json({
          success: false,
          error: "Voice synthesis is busy. Please wait a moment.",
        });
      }
      const statusOut = upstreamRes.status >= 500 ? 502 : upstreamRes.status;
      return res.status(statusOut).json({
        success: false,
        error: extractSarvamError(payload, "Could not generate speech."),
      });
    }

    const audioBase64 = Array.isArray(payload?.audios) ? payload.audios[0] : null;
    if (!audioBase64 || typeof audioBase64 !== "string") {
      return res.status(502).json({
        success: false,
        error: "Voice synthesis returned empty audio.",
      });
    }

    return res.status(200).json({
      success: true,
      audioBase64,
      mimeType: "audio/wav",
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      return res.status(504).json({
        success: false,
        error: "Voice synthesis timed out.",
      });
    }
    return res.status(502).json({
      success: false,
      error: "Could not reach voice synthesis service.",
    });
  }
}
