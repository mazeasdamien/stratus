/**
 * Filing and identity: moving at the provider, Sent and Drafts copies, accounts, aliases, the From line, the AI key.
 */

import { bodyFromParts } from "./body.js";
import { defaultModel, isValidProvider, normalizeProvider } from "./ai.js";
import { open } from "./crypto.js";
import { imapAppend, imapList, imapMove, imapOpen, imapPurge, imapSearch, imapSelect } from "./imap.js";
import { formatFrom, htmlToText, parseAddressList } from "./mime.js";
import { folderNameFor, icloudAct, mailboxList, resolveMailbox } from "./mailbox.js";
import { indexMessage, storeRows, unfollow, uncategorize, unindex } from "./store.js";
import { rowFromRaw } from "./sync.js";
import { FLAG_SEEN, bodyKey, hashHex, json, ui } from "./util.js";

/* ────────────────────────────────────────────────────────────────
   Filing: one destination name, one provider.
   ──────────────────────────────────────────────────────────────── */

/** Buckets every provider has, under the names this app uses. */
export const SYSTEM_FOLDERS = new Set(["inbox", "archive", "spam", "trash", "sent", "drafts"]);

export async function moveAtProvider(env, acct, msg, target) {
  const done = await icloudAct(env, acct, msg.mid || msg.pid, msg.folder, async (im, boxes, _here, uid) => {
    // Match the destination by the app's own folder name first, then by the
    // raw IMAP name, so both "spam" and "Junk" reach the same mailbox.
    const dest = resolveMailbox(boxes, target);
    if (!dest) {
      const folders = mailboxList(boxes);
      throw new Error(ui(`No mailbox matching "${target}". Server has: ${folders}`));
    }
    await imapMove(im, uid, dest.name);
  });
  if (!done) throw new Error(ui("This account has no stored credential"));
}

/**
 * Files the copy of a message you have just sent.
 *
 * SMTP delivers and forgets. It hands the message to the recipient's server and
 * keeps nothing for the sender, so unless a client puts a copy somewhere, a
 * sent message exists nowhere in your own mailbox — which is why Sent stayed
 * empty. Nothing else in the stack does it for us.
 *
 * Both halves matter: APPEND so the copy is at Apple and every device sees it,
 * and a row here so it appears in Sent the moment the composer closes rather
 * than whenever the next sync happens to reach that mailbox.
 */
export async function fileSentCopy(env, account, pass, raw, bccLine = "", onFiled = null) {
  // The local row first, and unconditionally. A message you have sent should
  // appear in Sent whatever the server then makes of the copy — tying the two
  // together meant one IMAP hiccup left you with no record of having written
  // anything, which is worse than a record that is briefly ahead of Apple.
  //
  // Parsed back out of the bytes that were actually sent rather than rebuilt
  // from the form fields, so what Sent shows is the message as it went.
  const { row, body, attachments } = rowFromRaw({ uid: 0, flags: FLAG_SEEN, raw }, "sent");
  const doc = bodyFromParts({ ...body, attachments });
  // The bytes carry no Bcc — that is the point of one — so it is added to the
  // row here. Sent is your own record, and "who else got this" is exactly what
  // you go back to Sent to find out.
  row.bcc_line = bccLine;
  const id = await hashHex(`msg|${account.id}|${row.pid}`, 16);
  await env.MAIL.put(bodyKey(id), JSON.stringify(doc), {
    httpMetadata: { contentType: "application/json" },
  });
  await storeRows(env, account.id, [row]);
  await env.DB.prepare("UPDATE messages SET has_body=1 WHERE account_id=? AND pid=?")
    .bind(account.id, row.pid)
    .run();
  await indexMessage(env, id, row, htmlToText(doc.html || ""));
  // Known to the caller as soon as the local row exists, even if Apple then
  // refuses the copy below: a follow-up attaches to this row, not to Apple's.
  onFiled?.(id);

  // Then Apple's copy, so every other device sees it too.
  const im = await imapOpen({ user: account.email, pass });
  try {
    const boxes = await imapList(im);
    const box = boxes.find((mb) => folderNameFor(mb) === "sent");
    if (!box) {
      const folders = mailboxList(boxes);
      throw new Error(ui(`no Sent mailbox — server has: ${folders}`));
    }
    // Already read: it is your own message, and an unread badge on Sent is
    // nobody's idea of new mail.
    await imapAppend(im, box.name, raw, FLAG_SEEN);
  } finally {
    await im.logout();
  }
}

/**
 * Forgets one message here, by its Message-ID rather than its row id.
 *
 * A draft is identified by the id it was written with, because that is the
 * only handle the client keeps between saves.
 */
export async function forgetLocal(env, accountId, pid) {
  if (!pid) return;
  const id = await hashHex(`msg|${accountId}|${pid}`, 16);
  await env.MAIL.delete(bodyKey(id)).catch(() => {});
  await env.DB.batch([
    env.DB.prepare("DELETE FROM messages WHERE id=?").bind(id),
    ...(await unindex(env, [id])),
    ...uncategorize(env, [id]),
    ...unfollow(env, [id]),
  ]);
}

/**
 * Keeps one draft at Apple, and drops the copy it supersedes.
 *
 * A draft is saved over and over as it is written, and IMAP has no notion of
 * replacing a message — APPEND only ever adds. Without the purge, one letter
 * written over a morning leaves a Drafts folder with forty copies of itself in
 * it, on every device.
 *
 * The local row goes in first and unconditionally, for the same reason the
 * Sent copy does: what you have written must be recoverable even when Apple
 * is having a bad minute.
 */
export async function fileDraftCopy(env, account, pass, raw, replaces) {
  const { row, body, attachments } = rowFromRaw({ uid: 0, flags: FLAG_SEEN, raw }, "drafts");
  const doc = bodyFromParts({ ...body, attachments });
  const id = await hashHex(`msg|${account.id}|${row.pid}`, 16);
  await env.MAIL.put(bodyKey(id), JSON.stringify(doc), {
    httpMetadata: { contentType: "application/json" },
  });
  await storeRows(env, account.id, [row]);
  await env.DB.prepare("UPDATE messages SET has_body=1 WHERE account_id=? AND pid=?")
    .bind(account.id, row.pid)
    .run();
  await indexMessage(env, id, row, htmlToText(doc.html || ""));
  if (replaces && replaces !== row.pid) await forgetLocal(env, account.id, replaces);

  const im = await imapOpen({ user: account.email, pass });
  try {
    const boxes = await imapList(im);
    const box = boxes.find((mb) => folderNameFor(mb) === "drafts");
    if (!box) {
      const folders = mailboxList(boxes);
      throw new Error(ui(`no Drafts mailbox — server has: ${folders}`));
    }
    await imapSelect(im, box.name);

    // The old copy goes before the new one lands, so a failure halfway leaves
    // one draft rather than none.
    if (replaces && replaces !== row.pid) {
      const uids = await imapSearch(im, `HEADER "Message-ID" "${String(replaces).replace(/["\\\r\n]/g, "")}"`);
      for (const uid of uids) await imapPurge(im, uid);
    }
    // \Draft is what tells Mail on a phone this is unfinished rather than
    // received, and \Seen keeps Drafts from wearing an unread badge.
    await imapAppend(im, box.name, raw, `${FLAG_SEEN} \\Draft`);
  } finally {
    await im.logout();
  }
  return row.pid;
}

/* ────────────────────────────────────────────────────────────────
   Public API (behind the cookie)
   ──────────────────────────────────────────────────────────────── */

export async function accountById(env, id) {
  return env.DB.prepare("SELECT * FROM accounts WHERE id=?").bind(id).first();
}

/** The other addresses an account sends from: iCloud aliases, a custom domain. */
export async function aliasesOf(env, acct) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(`aliases_${acct.id}`).first();
  try {
    return row ? JSON.parse(row.value) : [];
  } catch {
    return [];
  }
}

/**
 * Who a message goes out as: the address, and the From: header that names it.
 *
 * Every reply used to leave from the account's main address — including the
 * reply to mail that arrived at an alias or a Hide My Email address, which
 * handed the sender the very address the alias existed to keep from them.
 * An address is accepted if it is the account's own, one of its listed
 * aliases, or the address the message being answered was sent to.
 * Anything else falls back to the main address rather than letting a request
 * pick an arbitrary sender.
 */
export async function senderFor(env, acct, wanted, orig) {
  const want = String(wanted || "").trim().toLowerCase();
  let address = acct.email;
  if (want && want !== acct.email.toLowerCase()) {
    const own = (await aliasesOf(env, acct)).map((a) => a.toLowerCase());
    const received = orig
      ? parseAddressList(`${orig.to_line || ""}, ${orig.cc_line || ""}`).map((a) => a.email)
      : [];
    if (own.includes(want) || received.includes(want)) address = want;
  }
  return { address, header: formatFrom(acct.label, address) };
}

const KEY_SETTING = { anthropic: "claude_key", gemini: "gemini_key" };
const MODEL_SETTING = { anthropic: "claude_model", gemini: "gemini_model" };
const envKeyFor = (env, provider) =>
  normalizeProvider(provider) === "gemini" ? env.GEMINI_API_KEY || "" : env.ANTHROPIC_API_KEY || "";

/**
 * Which AI provider is active ("anthropic" or "gemini").
 *
 * Uses the explicit setting first; if none is stored yet, falls back to Gemini
 * only when a Gemini key exists and no Anthropic key does, so existing
 * Anthropic setups stay untouched.
 */
export async function aiProvider(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key='ai_provider'").first();
  if (isValidProvider(row?.value)) return row.value;
  if (!env.ANTHROPIC_API_KEY) {
    const claude = await env.DB.prepare("SELECT 1 FROM settings WHERE key='claude_key'").first();
    if (!claude) {
      if (env.GEMINI_API_KEY) return "gemini";
      const gem = await env.DB.prepare("SELECT 1 FROM settings WHERE key='gemini_key'").first();
      if (gem) return "gemini";
    }
  }
  return "anthropic";
}

/**
 * The stored + env key state for one provider, without ever returning the raw
 * key to a route that should not expose it.
 */
export async function aiKeyInfo(env, provider) {
  const p = normalizeProvider(provider);
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(KEY_SETTING[p]).first();
  const box = row?.value ? await open(env.ENC_KEY, row.value) : null;
  const stored = box?.key || "";
  const secret = envKeyFor(env, p);
  const chosen = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(MODEL_SETTING[p]).first();
  return {
    key: stored || secret || "",
    stored: !!stored,
    secret: !!secret,
    tail: (stored || secret || "").slice(-4),
    model: chosen?.value || defaultModel(p, env),
    modelStored: !!chosen?.value,
  };
}

/** The key for one provider: sealed in D1 first, Worker secret second. */
export async function aiKeyFor(env, provider) {
  return (await aiKeyInfo(env, provider)).key;
}

/** The model for one provider: chosen in Settings first, env/default second. */
export async function aiModelFor(env, provider) {
  const p = normalizeProvider(provider);
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(MODEL_SETTING[p]).first();
  return row?.value || defaultModel(p, env);
}

/** Active `{ provider, key, model }` for the writing assistant and summaries. */
export async function aiConfig(env) {
  const provider = await aiProvider(env);
  const info = await aiKeyInfo(env, provider);
  return { provider, key: info.key, model: info.model };
}

/** Backwards-compatible helpers for the active provider's key and model. */
export async function aiKey(env) {
  return (await aiConfig(env)).key;
}

export async function aiModel(env) {
  return (await aiConfig(env)).model;
}
