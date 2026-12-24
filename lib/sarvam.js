// lib/sarvam.js — Shared helpers for Sarvam AI STT/TTS serverless handlers

export const SARVAM_BASE_URL = "https://api.sarvam.ai";

export function applyCorsHeaders(res, methods = "POST, OPTIONS") {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", methods);
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

export function getSarvamApiKey() {
  const apiKey = (process.env.SARVAM_API_KEY || "").trim();
  if (!apiKey) {
    throw {
      status: 503,
      message: "Voice service is not configured yet (missing SARVAM_API_KEY).",
    };
  }
  return apiKey;
}

export async function parseJsonBody(req, maxBytes = 6 * 1024 * 1024) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
      return req.body;
    }
    const rawStr = Buffer.isBuffer(req.body)
      ? req.body.toString("utf8")
      : String(req.body);
    if (!rawStr.trim()) {
      throw { status: 400, message: "Request body is empty." };
    }
    try {
      return JSON.parse(rawStr);
    } catch {
      throw { status: 400, message: "Invalid JSON body." };
    }
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw { status: 413, message: "Audio payload is too large." };
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    throw { status: 400, message: "Request body is empty." };
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw { status: 400, message: "Invalid JSON body." };
  }
}

export async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function parseResponseJsonSafe(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 300) };
  }
}

export function extractSarvamError(payload, fallback) {
  if (!payload || typeof payload !== "object") return fallback;
  const candidate =
    payload.error?.message ||
    (typeof payload.error === "string" ? payload.error : null) ||
    (typeof payload.detail === "string" ? payload.detail : null) ||
    payload.message;
  if (typeof candidate === "string" && candidate.trim()) {
    return candidate.trim().slice(0, 220);
  }
  return fallback;
}
