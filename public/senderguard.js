/**
 * Does this sender pose as somebody it is not? A pure function over the From
 * name and the From address, shared by the reader (window.SenderGuard) and the
 * tests, like sendguard.js is.
 *
 * It looks for three things, and warns only on those:
 *
 *   brand-name       the display name is a well-known brand, perhaps with a
 *                    role after it ("PayPal", "Microsoft account team"), and
 *                    the address is not at one of that brand's domains
 *   lookalike-domain the address's domain is one character from a brand's,
 *                    or is the brand with digits, hyphens or lookalike letters
 *                    put in (paypa1, pay-pal, rnicrosoft, or a Cyrillic а in
 *                    xn--pypal-4ve), or is the brand's own name under a top
 *                    level that is mostly spam, or puts the brand's name in
 *                    front of somebody else's domain (paypal.com.evil.test)
 *   name-is-address  the display name is a web address, or has an address
 *                    in it, that is not the sender's
 *
 * A false alarm teaches people to ignore the bar, so each rule is narrow on
 * purpose. A display name counts as naming a brand only when it is nothing
 * but the brand, generic role words and the brand's own words and addresses: "Amazonia Travel", "Dr. Apple" and
 * "Camille via LinkedIn" are not "Amazon", "Apple" and "LinkedIn". Whether
 * the sender is somebody you know is for the caller to decide; this does not
 * look at your contacts.
 */

import "./i18n.js";

const { t } = globalThis.StratusI18n;

/**
 * The brands phishing impersonates most.
 *
 *   names  What the display name says, lowercased words. "aws" is Amazon's.
 *   slds   The registered names it really sends from, under any top level
 *          that is not mostly abuse. So "amazon" covers amazon.com, amazon.fr
 *          and amazon.co.uk, and every subdomain of them. Not the free-mail
 *          domains of a brand's mailboxes (icloud.com, outlook.com, gmail.com):
 *          anyone can register an address there.
 */
export const BRANDS = [
  { brand: "Microsoft", names: ["microsoft", "office 365", "microsoft 365", "office365", "onedrive", "skype", "xbox"], slds: ["microsoft", "microsoftonline", "microsoft365", "office", "office365", "skype", "xbox", "windows", "azure", "sharepoint", "onedrive", "bing"] },
  { brand: "Apple", names: ["apple", "apple id", "icloud", "itunes", "app store", "apple music", "apple pay"], slds: ["apple", "itunes"] },
  { brand: "Google", names: ["google", "gmail", "youtube", "google workspace", "google drive", "google calendar", "google play"], slds: ["google", "youtube", "withgoogle"] },
  { brand: "Amazon", names: ["amazon", "amazon web services", "aws", "amazon prime", "prime video", "amazon pay"], slds: ["amazon", "amazonaws", "primevideo"] },
  { brand: "PayPal", names: ["paypal"], slds: ["paypal", "paypalobjects", "paypal-communication"] },
  { brand: "LinkedIn", names: ["linkedin"], slds: ["linkedin", "licdn"] },
  { brand: "Dropbox", names: ["dropbox"], slds: ["dropbox", "dropboxmail"] },
  { brand: "Facebook", names: ["facebook", "instagram", "meta business", "meta platforms"], slds: ["facebook", "facebookmail", "fb", "instagram", "meta", "metamail"] },
  { brand: "WhatsApp", names: ["whatsapp"], slds: ["whatsapp"] },
  { brand: "Netflix", names: ["netflix"], slds: ["netflix"] },
  { brand: "Adobe", names: ["adobe", "adobe sign", "adobe creative cloud"], slds: ["adobe", "adobesign", "echosign"] },
  { brand: "DHL", names: ["dhl", "dhl express"], slds: ["dhl"] },
  { brand: "FedEx", names: ["fedex"], slds: ["fedex"] },
  { brand: "UPS", names: ["ups"], slds: ["ups"] },
  { brand: "USPS", names: ["usps"], slds: ["usps"] },
  { brand: "La Poste", names: ["la poste", "colissimo", "chronopost"], slds: ["laposte", "colissimo", "chronopost", "lapostegroupe"] },
  { brand: "eBay", names: ["ebay"], slds: ["ebay", "ebaycdn"] },
  { brand: "DocuSign", names: ["docusign"], slds: ["docusign"] },
  { brand: "Zoom", names: ["zoom"], slds: ["zoom", "zoomgov"] },
  { brand: "Spotify", names: ["spotify"], slds: ["spotify"] },
  { brand: "Coinbase", names: ["coinbase"], slds: ["coinbase"] },
  { brand: "Binance", names: ["binance"], slds: ["binance"] },
  { brand: "Revolut", names: ["revolut"], slds: ["revolut"] },
];

/** Words that follow a brand in a sender name without making it somebody else. */
const ROLE_WORDS = new Set(
  ("support team security billing service services customer care account accounts notification notifications alert alerts " +
    "noreply reply no do not help helpdesk desk store order orders payment payments reward rewards shipping delivery " +
    "update updates verification verify admin administrator administration online mail email safety recovery center " +
    "centre department dept official inc corp corporation ltd llc 365 web cloud business pay id login signin sign in " +
    "confirmation invoice invoices statement statements refund refunds claim claims promo offers offer deals " +
    "subscription subscriptions renewal membership wallet portal info news newsletter marketing digital premium plus " +
    "developer developers partner partners seller sellers prime express parcel tracking com fr co uk net org de es it " +
    "nl us ca au the your my").split(" ")
);

/** Top levels brands do not use and phishing does. */
const RISKY_TLDS = new Set("tk ml ga cf gq xyz top click link support help online site store shop icu buzz work info biz cc ws pw su zip mov".split(" "));
/** Second-level suffixes, so that amazon.co.uk is amazon and not "co". */
const SECOND_LEVEL = new Set("co com org net gov ac edu or ne go".split(" "));
/** Top levels a display name written as a web address plausibly ends in. */
const NAME_TLDS = new Set("com net org fr de uk io co us eu info biz ch be nl es it ca au jp ru br se no dk fi pl pt gov edu me tv app dev ai".split(" "));

/** { sld, tld, domain } of a host: the registered name, what follows it, and both. */
export function registrable(host) {
  const labels = String(host || "").toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  if (labels.length < 2) return { sld: labels[0] || "", tld: "", domain: labels[0] || "" };
  const long = labels.length >= 3 && labels.at(-1).length === 2 && SECOND_LEVEL.has(labels.at(-2));
  const cut = long ? 3 : 2;
  const tail = labels.slice(-cut);
  return { sld: tail[0], tld: tail.slice(1).join("."), domain: tail.join(".") };
}

/**
 * A label of an internationalised domain, from its xn-- form (RFC 3492), or
 * null when it is not valid punycode. Here so that xn--pypal-4ve.com can be
 * read as the "pаypal" it shows in a mail client, Cyrillic а and all.
 */
export function punyDecode(s) {
  const out = [];
  let n = 128, i = 0, bias = 72;
  const dash = s.lastIndexOf("-");
  for (let j = 0; j < Math.max(dash, 0); j++) out.push(s.charCodeAt(j));
  for (let at = dash > 0 ? dash + 1 : 0; at < s.length; ) {
    const old = i;
    for (let w = 1, k = 36; ; k += 36) {
      if (at >= s.length) return null;
      const c = s.charCodeAt(at++);
      const d = c >= 48 && c <= 57 ? c - 22 : c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 97 : 36;
      if (d >= 36) return null;
      i += d * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (d < t) break;
      w *= 36 - t;
    }
    const len = out.length + 1;
    let delta = old === 0 ? Math.floor((i - old) / 700) : Math.floor((i - old) / 2);
    delta += Math.floor(delta / len);
    let k = 0;
    for (; delta > 455; k += 36) delta = Math.floor(delta / 35);
    bias = k + Math.floor((36 * delta) / (delta + 38));
    n += Math.floor(i / len);
    i %= len;
    if (n > 0x10ffff) return null;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

/** Cyrillic and Greek letters drawn like Latin ones, and the Latin letter they pass for. */
const FOLD = Object.fromEntries(
  ("аa еe оo рp сc уy хx іi јj ѕs ԁd һh ӏl ԛq ԝw ёe їi кk " +
    "АA ВB ЕE КK МM НH ОO РP СC ТT УY ХX ІI ЈJ ЅS " +
    "αa εe ιi κk νv οo ρp υu χx " +
    "ΑA ΒB ΕE ΖZ ΗH ΙI ΚK ΜM ΝN ΟO ΡP ΤT ΥY ΧX").split(" ").map((p) => [p[0], p[1]])
);

/**
 * A word as the Latin one it is drawn to look like, when every letter in it
 * is Latin or passes for Latin; otherwise as it is. So "Pаypal" with a
 * Cyrillic а is "Paypal", while "Иван" and "Αλέξανδρος", which have letters
 * no Latin one looks like, are left as they are and never match a brand.
 */
const fold = (word) => {
  const latin = [...word].map((ch) => FOLD[ch] || ch).join("");
  return /^[\x00-\x7f]*$/.test(latin) ? latin : word;
};

/** A host as it reads on screen: xn-- labels decoded, look-alike letters folded. */
const plainHost = (host) =>
  String(host || "").toLowerCase().split(".").map((l) => fold(l.startsWith("xn--") ? punyDecode(l.slice(4)) ?? l : l).toLowerCase()).join(".");

/** The word letters look alike in, with what is put in to disguise it taken out. */
const collapse = (s) =>
  s.replace(/rn/g, "m").replace(/vv/g, "w").replace(/-/g, "").replace(/[il]/g, "l");
const LEET = { 0: "o", 1: "l", 3: "e", 4: "a", 5: "s", 7: "t" };
const skeletons = (s) => [
  collapse(s.replace(/[013457]/g, (d) => LEET[d]).replace(/\d/g, "")),
  collapse(s.replace(/\d/g, "")),
];

/** One edit apart: a letter inserted, deleted, substituted or two swapped. `kinds` limits which. */
function oneEdit(a, b, substitution) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    let i = 0;
    while (a[i] === b[i]) i++;
    if (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)) return true;
    return substitution && a.slice(i + 1) === b.slice(i + 1);
  }
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  return s.slice(i) === l.slice(i + 1);
}

const words = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .map(fold)
    .join(" ")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Every address written somewhere in a display name. */
const IN_NAME = /[^\s@<>"'()[\],;:]+@([^\s@<>"'()[\],;:]+\.[a-z]{2,})/gi;

/**
 * The brand a display name is, if it is one and nothing else. An address
 * written into the name is set aside first, and the brand's own words may
 * follow it: "PayPal (service@paypal.com)" is a name that says PayPal.
 */
function brandNamed(name) {
  const w = words(String(name || "").replace(IN_NAME, " "));
  if (!w.length || / via /i.test(` ${name} `)) return null;
  const body = w[0] === "the" ? w.slice(1) : w;
  let best = null;
  for (const b of BRANDS) {
    const own = new Set([...b.names.flatMap((x) => x.split(" ")), ...b.slds]);
    for (const alias of b.names) {
      const a = alias.split(" ");
      if (a.length <= body.length && a.every((x, i) => body[i] === x) && body.slice(a.length).every((x) => ROLE_WORDS.has(x) || own.has(x))) {
        if (!best || a.length > best.len) best = { brand: b, len: a.length };
      }
    }
  }
  return best && best.brand;
}

const atBrand = (b, host) => {
  const r = registrable(host);
  return b.slds.includes(r.sld) && !RISKY_TLDS.has(r.tld.split(".").pop());
};

/**
 * The brand a domain is dressed up as, if it is, and how. The domain is read
 * as a mail client shows it, so xn--pypal-4ve.com is "pаypal.com" and is
 * caught like any other disguise.
 */
function lookalikeOf(host) {
  const shown = plainHost(host);
  const r = registrable(shown);
  if (!r.sld) return null;
  const raw = registrable(host).sld;
  // What stands in front of the registered name: "paypal" and "com" in paypal.com.evil.test.
  const front = shown.split(".").slice(0, -r.domain.split(".").length);
  for (const b of BRANDS) {
    if (atBrand(b, host)) continue;
    const real = b.slds[0];
    // The brand's own name under a top level that is mostly spam, or spelt
    // in letters that only look like its own.
    if (b.slds.includes(r.sld)) return { brand: b, real: `${real}.com`, how: r.sld === raw ? "tld" : "disguised" };
    // The brand's name in front of somebody else's domain. Names under five
    // letters (ups, dhl, zoom) are left out: zoom.acme.com is a meeting room.
    if (real.length >= 5 && front.includes(real)) return { brand: b, real: `${real}.com`, how: "front" };
    const mine = skeletons(r.sld);
    const theirs = collapse(real);
    if (r.sld.length >= 3 && mine.includes(theirs)) {
      return { brand: b, real: `${real}.com`, how: "disguised" };
    }
    // One edit. Short names (apple, zoom) take no substitution and no plural,
    // because ample, zoos and apples are words with sites of their own.
    if (real.length >= 5 && r.sld !== `${real}s` && oneEdit(r.sld, real, real.length >= 6)) {
      return { brand: b, real: `${real}.com`, how: "typo" };
    }
  }
  return null;
}

const WEBADDR = /^(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9-]+\.)+([a-z]{2,}))\/?$/i;

/**
 * The hosts the display name claims to be an address at: of every address
 * written anywhere in it ("PayPal (service@paypal.com)"), or of the name when
 * it is a web address on its own.
 */
function nameHosts(name) {
  const n = String(name || "").trim().replace(/^["']+|["']+$/g, "");
  const hosts = [...n.matchAll(IN_NAME)].map((a) => a[1].toLowerCase()).filter((h) => NAME_TLDS.has(h.split(".").pop()));
  const w = WEBADDR.exec(n);
  if (w && NAME_TLDS.has(w[2].toLowerCase())) hosts.push(w[1].toLowerCase());
  return hosts;
}

/**
 * What to say about this sender, as [{ kind, text }]; empty when there is
 * nothing to say. `text` is a sentence, with the real address in it.
 */
export function senderWarnings(fromName, fromEmail) {
  const email = String(fromEmail || "").trim().toLowerCase();
  const host = email.includes("@") ? email.split("@").pop() : "";
  if (!host) return [];
  const out = [];

  const named = brandNamed(fromName);
  if (named && !atBrand(named, host)) {
    out.push({ kind: "brand-name", text: t("The sender's name says {brand}, but the message came from {email}, which is not one of {brand}'s addresses.", { brand: named.brand, email }) });
  }

  const like = lookalikeOf(host);
  if (like) {
    const values = { email, domain: registrable(host).domain, brand: like.brand.brand, real: like.real };
    const text =
      like.how === "tld"
        ? t("The address {email} is at a look-alike domain: {domain} borrows the name of {brand} on a domain it does not use.", values)
        : like.how === "front"
          ? t("The address {email} is at a look-alike domain: it starts with {brand}'s name, but the domain is {domain}, which is not {brand}'s.", values)
          : t("The address {email} is at a look-alike domain: {domain} looks like {real}, which belongs to {brand}, but is not it.", values);
    out.push({ kind: "lookalike-domain", text });
  }

  if (nameHosts(fromName).some((h) => registrable(h).domain !== registrable(host).domain)) {
    out.push({ kind: "name-is-address", text: t("The sender's name shows {name}, but the message came from {email}.", { name: String(fromName).trim(), email }) });
  }
  return out;
}

// The reader reaches it from the page's own script.
if (typeof window !== "undefined") window.SenderGuard = { senderWarnings };
