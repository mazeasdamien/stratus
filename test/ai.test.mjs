/**
 * Writing assistant dual-provider tests (Anthropic + Gemini):
 * model filtering, ordering, REST request/response handling, thought-part
 * stripping, refusal/error propagation, and provider selection.
 */
import { eq, ok } from "./harness.mjs";
import { isWritingGeminiModel, sortGeminiModels, usableModels as geminiModels, keyRefused as geminiKeyRefused, rewrite as geminiRewrite } from "../src/gemini.js";
import { defaultModel, isValidProvider, normalizeProvider, providerLabel, rewrite as aiRewrite } from "../src/ai.js";

console.log("\n-- assistant : modèles Gemini et tri ---------");
{
  ok(isWritingGeminiModel({ name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] }), "gemini-2.5-flash retenu");
  ok(isWritingGeminiModel({ name: "models/gemini-3.0-pro-preview", supportedGenerationMethods: ["generateContent", "countTokens"] }), "gemini-3.0-pro-preview retenu");
  ok(!isWritingGeminiModel({ name: "models/gemini-2.5-flash-image", supportedGenerationMethods: ["generateContent"] }), "modèle image écarté");
  ok(!isWritingGeminiModel({ name: "models/gemini-2.5-flash-preview-tts", supportedGenerationMethods: ["generateContent"] }), "modèle TTS écarté");
  ok(!isWritingGeminiModel({ name: "models/gemini-2.5-flash-native-audio-preview", supportedGenerationMethods: ["generateContent"] }), "modèle audio natif écarté");
  ok(!isWritingGeminiModel({ name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] }), "embedding écarté");
  ok(!isWritingGeminiModel({ name: "models/gemini-2.5-pro", supportedGenerationMethods: ["countTokens"] }), "sans generateContent, écarté");

  eq(
    sortGeminiModels([
      "gemini-2.0-flash",
      "gemini-2.5-flash-preview-05-20",
      "gemini-2.5-flash",
      "gemini-3.0-pro-preview",
      "gemini-2.5-pro",
      "gemini-2.5-flash",
    ]),
    [
      "gemini-3.0-pro-preview",
      "gemini-2.5-flash",
      "gemini-2.5-pro",
      "gemini-2.5-flash-preview-05-20",
      "gemini-2.0-flash",
    ],
    "les plus récents d'abord, stables avant les préversions, sans doublons"
  );
}

console.log("\n-- assistant : appels REST Gemini et dispatch ---------");
{
  eq(isValidProvider("anthropic"), true, "anthropic accepté");
  eq(isValidProvider("gemini"), true, "gemini accepté");
  eq(isValidProvider("openai"), false, "autre fournisseur refusé");
  eq(normalizeProvider("gemini"), "gemini", "normalizeProvider garde gemini");
  eq(normalizeProvider("autre"), "anthropic", "normalizeProvider retombe sur anthropic");
  eq(providerLabel("gemini"), "Gemini", "libellé Gemini");
  eq(defaultModel("gemini", {}), "gemini-2.5-flash", "modèle Gemini par défaut");
  eq(defaultModel("gemini", { GEMINI_MODEL: "gemini-3.0-pro" }), "gemini-3.0-pro", "GEMINI_MODEL prioritaire");

  const origFetch = globalThis.fetch;
  try {
    // 1. Liste paginée + clé dans l'en-tête (jamais dans l'URL).
    const seen = [];
    globalThis.fetch = async (url, init) => {
      seen.push({ url: String(url), headers: init?.headers || {}, body: init?.body ? JSON.parse(init.body) : null });
      if (String(url).includes("pageToken=p2")) {
        return new Response(JSON.stringify({
          models: [{ name: "models/gemini-3.0-flash", supportedGenerationMethods: ["generateContent"] }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        models: [
          { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
          { name: "models/gemini-2.5-flash-image", supportedGenerationMethods: ["generateContent"] },
        ],
        nextPageToken: "p2",
      }), { status: 200 });
    };

    const listed = await geminiModels("AIza-secret-test");
    eq(listed.models, ["gemini-3.0-flash", "gemini-2.5-flash"], "pagination suivie et modèles filtrés/triés");
    ok(seen.every((s) => !s.url.includes("AIza-secret-test")), "la clé ne passe jamais dans l'URL");
    ok(seen.every((s) => s.headers["x-goog-api-key"] === "AIza-secret-test"), "la clé passe dans x-goog-api-key");

    // 2. Clé refusée par Gemini.
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { message: "API key not valid." } }), { status: 400 });
    eq(await geminiKeyRefused("bad"), "API key not valid.", "erreur API Gemini remontée clairement");

    // 3. Réécriture via ai.rewrite("gemini", ...) : filtre les parties thought.
    seen.length = 0;
    globalThis.fetch = async (url, init) => {
      seen.push({ url: String(url), headers: init?.headers || {}, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({
        candidates: [{
          finishReason: "STOP",
          content: {
            parts: [
              { text: "Réflexion interne à cacher", thought: true },
              { text: "Bonjour, c'est bien noté." },
            ],
          },
        }],
      }), { status: 200 });
    };
    const res = await aiRewrite("gemini", "AIza-k", "gemini-2.5-flash", { system: "Corrige", text: "bjr", effort: "low" });
    eq(res, { text: "Bonjour, c'est bien noté." }, "les parties thought sont filtrées et le texte sort propre");
    eq(seen[0].body.systemInstruction.parts[0].text, "Corrige", "systemInstruction envoyé");
    eq(seen[0].body.contents[0].parts[0].text, "bjr", "texte utilisateur envoyé");

    // 4. Refus sécurité & MAX_TOKENS.
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ candidates: [{ finishReason: "SAFETY", content: { parts: [{ text: "x" }] } }] }), { status: 200 });
    eq((await geminiRewrite("k", "gemini-2.5-flash", { system: "s", text: "t" })).error, "Gemini declined to write this one", "refus SAFETY détecté");

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "coupé" }] } }] }), { status: 200 });
    eq((await geminiRewrite("k", "gemini-2.5-flash", { system: "s", text: "t" })).error, "That ran out of room before it finished", "MAX_TOKENS détecté");

    // 5. Réseau injoignable.
    globalThis.fetch = async () => { throw new Error("network down"); };
    eq(await geminiKeyRefused("k"), "could not reach Gemini", "échec réseau signalé proprement");
  } finally {
    globalThis.fetch = origFetch;
  }
}
