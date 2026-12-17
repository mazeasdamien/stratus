/**
 * Unified writing-assistant dispatch over Anthropic (Claude) and Google Gemini.
 */
import * as claude from "./claude.js";
import * as gemini from "./gemini.js";

export const PROVIDERS = ["anthropic", "gemini"];

export const normalizeProvider = (p) => (p === "gemini" ? "gemini" : "anthropic");
export const isValidProvider = (p) => p === "anthropic" || p === "gemini";
export const providerLabel = (p) => (normalizeProvider(p) === "gemini" ? "Gemini" : "Anthropic");

export const defaultModel = (provider, env) =>
  normalizeProvider(provider) === "gemini"
    ? env?.GEMINI_MODEL || gemini.DEFAULT_MODEL
    : env?.CLAUDE_MODEL || claude.DEFAULT_MODEL;

export const keyRefused = (provider, key) =>
  normalizeProvider(provider) === "gemini" ? gemini.keyRefused(key) : claude.keyRefused(key);

export const usableModels = (provider, key) =>
  normalizeProvider(provider) === "gemini" ? gemini.usableModels(key) : claude.usableModels(key);

export const rewrite = (provider, key, model, opts) =>
  normalizeProvider(provider) === "gemini" ? gemini.rewrite(key, model, opts) : claude.rewrite(key, model, opts);
