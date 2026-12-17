/**
 * The writing assistant's line to Google's Gemini API.
 *
 * Mirrors src/claude.js — proving a key, listing the text-generation models
 * it can reach, and asking for one rewrite — over plain fetch() with the key
 * in the x-goog-api-key header so it never travels in a URL.
 */
import { ui } from "./util.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const TIMEOUT_MS = 90_000;

/** What the assistant writes with on Gemini until Settings or GEMINI_MODEL says otherwise. */
export const DEFAULT_MODEL = "gemini-2.5-flash";

const EXCLUDED_MODEL = /(?:^|-)(?:image|tts|audio|live|embedding|robotics|computer-use|deep-research|vision|native-audio)(?:-|$)/i;
const REFUSAL_REASONS = new Set(["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"]);

function parseVersion(id) {
  const m = /^gemini-(\d+)(?:\.(\d+))?/i.exec(id);
  return m ? [Number(m[1]), Number(m[2] || 0)] : [0, 0];
}

/** Newest Gemini release first; within the same version, stable before preview/exp. */
export function sortGeminiModels(ids) {
  return [...new Set(ids)].sort((a, b) => {
    const [aMaj, aMin] = parseVersion(a);
    const [bMaj, bMin] = parseVersion(b);
    if (aMaj !== bMaj) return bMaj - aMaj;
    if (aMin !== bMin) return bMin - aMin;
    const aPre = /-(?:preview|exp|experimental)\b/i.test(a) ? 1 : 0;
    const bPre = /-(?:preview|exp|experimental)\b/i.test(b) ? 1 : 0;
    if (aPre !== bPre) return aPre - bPre;
    return a.localeCompare(b);
  });
}

/** True for Gemini models that can write email text with generateContent. */
export function isWritingGeminiModel(m) {
  const methods = m?.supportedGenerationMethods;
  if (!Array.isArray(methods) || !methods.includes("generateContent")) return false;
  const id = String(m?.name || "").replace(/^models\//, "");
  return /^gemini-/i.test(id) && !EXCLUDED_MODEL.test(id);
}

async function apiFetch(path, key, init = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { "x-goog-api-key": key, ...(init.headers || {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { error: ui("could not reach Gemini") };
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    return { error: data?.error?.message || `HTTP ${res.status}` };
  }
  return { data };
}

/** Gemini's verdict on a key: null when it works, the reason when it does not. */
export async function keyRefused(key) {
  const out = await apiFetch("/models?pageSize=1", key);
  return out.error || null;
}

/** Every Gemini writing model this key can reach, newest first. */
export async function usableModels(key) {
  const found = [];
  let pageToken = "";
  for (let page = 0; page < 4; page++) {
    const qs = pageToken ? `?pageSize=100&pageToken=${encodeURIComponent(pageToken)}` : "?pageSize=100";
    const out = await apiFetch(`/models${qs}`, key);
    if (out.error) return { error: out.error };
    for (const m of out.data?.models || []) {
      if (isWritingGeminiModel(m)) found.push(String(m.name).replace(/^models\//, ""));
    }
    pageToken = out.data?.nextPageToken || "";
    if (!pageToken) break;
  }
  return { models: sortGeminiModels(found) };
}

/**
 * One rewrite via generateContent: system prompt in systemInstruction,
 * user draft/message as the only user turn, thought parts filtered out.
 */
export async function rewrite(key, model, { system, text }) {
  const out = await apiFetch(`/models/${encodeURIComponent(model)}:generateContent`, key, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text }] }],
      generationConfig: { maxOutputTokens: 8192 },
    }),
  });
  if (out.error) return { error: out.error };

  const data = out.data;
  if (data?.promptFeedback?.blockReason) {
    return { error: ui("Gemini declined to write this one") };
  }
  const cand = data?.candidates?.[0];
  if (cand?.finishReason && REFUSAL_REASONS.has(cand.finishReason)) {
    return { error: ui("Gemini declined to write this one") };
  }
  if (cand?.finishReason === "MAX_TOKENS") {
    return { error: ui("That ran out of room before it finished") };
  }
  const reply = (cand?.content?.parts || [])
    .filter((p) => typeof p?.text === "string" && !p.thought)
    .map((p) => p.text)
    .join("")
    .trim();
  return reply ? { text: reply } : { error: ui("The model returned nothing usable") };
}
