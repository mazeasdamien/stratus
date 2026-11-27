/**
 * Sender warnings (public/senderguard.js) against a table of real-world
 * shaped senders. The benign half matters as much as the hostile half: every
 * false alarm is a reason to stop reading the bar.
 */
import { eq, ok } from "./harness.mjs";
import { registrable, senderWarnings } from "../public/senderguard.js";

const kinds = (name, email) => senderWarnings(name, email).map((w) => w.kind);

// What a real company, a newsletter and a person look like: nothing to say.
const BENIGN = [
  ["Apple", "no_reply@email.apple.com"],
  ["Apple Developer", "developer@insideapple.apple.com"],
  ["Apple", "noreply@apple.com"],
  ["Amazon Web Services", "no-reply-aws@amazon.com"],
  ["AWS Notifications", "no-reply@sns.amazonaws.com"],
  ["Amazon", "auto-confirm@amazon.fr"],
  ["Amazon.fr", "commandes@amazon.fr"],
  ["Amazon", "shipment-tracking@amazon.co.uk"],
  ["PayPal", "service@paypal.fr"],
  ["PayPal", "service@mail.paypal.com"],
  ["Microsoft account team", "account-security-noreply@accountprotection.microsoft.com"],
  ["Microsoft", "microsoft-noreply@microsoft.com"],
  ["Google", "no-reply@accounts.google.com"],
  ["Google Calendar", "calendar-notification@google.com"],
  ["Netflix", "info@mailer.netflix.com"],
  ["LinkedIn", "messages-noreply@linkedin.com"],
  ["Zoom", "no-reply@zoom.us"],
  ["DHL Express", "noreply@dhl.com"],
  ["La Poste", "ne-pas-repondre@laposte.fr"],
  // A "via" service names a person, not the brand.
  ["Camille via Substack", "no-reply@substack.com"],
  ["Jane Doe via LinkedIn", "messages-noreply@linkedin.com"],
  ["Léa (via Google Drive)", "drive-shares-noreply@google.com"],
  // A name that happens to contain a brand word.
  ["Amazonia Travel", "hello@amazonia-travel.test"],
  ["Dr. Apple", "drapple@clinic.test"],
  ["Apple Hospitality REIT", "ir@applereit.test"],
  ["Orange County Library", "desk@ocl.test"],
  ["Paypal Fan Club of Lyon", "club@fans.test"],
  ["John Zoom", "john@zoomwork.test"],
  // Ordinary people and companies.
  ["Camille Roux", "camille@atelier-roux.test"],
  ["Studio Dupont", "contact@studio-dupont.test"],
  ["", "alone@example.test"],
  // A name that is an address, and is the sender's.
  ["alice@acme.test", "alice@acme.test"],
  ["billing@acme.test", "noreply@acme.test"],
  ["acme.test", "hello@mail.acme.test"],
  // Domains that are merely near a short brand.
  ["Ample Works", "hi@ample.test"],
  ["Maples", "hi@apples.test"],
  // A brand's name with its own address in it, sent from that address.
  ["PayPal service@paypal.com", "service@paypal.com"],
  ["PayPal (service@paypal.com)", "service@mail.paypal.com"],
  ["Camille Roux (camille@atelier-roux.fr)", "camille@atelier-roux.fr"],
  // A brand's own domains and subdomains, however deep.
  ["PayPal", "x@paypal.com"],
  ["Apple", "no_reply@email.apple.com"],
  ["Google", "a@b.c.google.com"],
  ["Amazon", "x@marketplace.amazon.co.uk"],
  // A brand word in front of a domain that is somebody's own, short brands left out.
  ["Zoom room", "rooms@zoom.studio-dupont.test"],
  ["Mail", "ups@ups.acme.test"],
  // Names and domains not written in the Latin alphabet.
  ["Иван Петров", "ivan@mail.ru"],
  ["Ольга (olga@yandex.ru)", "olga@yandex.ru"],
  ["Αλέξανδρος Παπαδόπουλος", "alex@example.gr"],
  ["Νίκος", "nikos@otenet.gr"],
  ["Пример", "info@xn--e1afmkfd.xn--p1ai"],
  ["王伟", "wang@qq.com"],
];
for (const [name, email] of BENIGN) eq(kinds(name, email), [], `no warning for ${JSON.stringify(name)} <${email}>`);

// The three things worth a bar.
const HOSTILE = [
  ["PayPal", "service@paypa1.com", ["brand-name", "lookalike-domain"]],
  ["PayPal Security", "security@gmail.com", ["brand-name"]],
  ["Microsoft Account Team", "no-reply@outlook.com", ["brand-name"]],
  ["Apple Support", "support@icloud.com", ["brand-name"]],
  ["Apple ID", "appleid@secure-apple.test", ["brand-name"]],
  ["Amazon", "orders@amazon-orders.xyz", ["brand-name"]],
  ["Netflix", "billing@netfllx.com", ["brand-name", "lookalike-domain"]],
  ["DHL Express", "info@dhl-delivery.top", ["brand-name"]],
  ["Google Security Alert", "no-reply@gooogle.com", ["brand-name", "lookalike-domain"]],
  ["Microsoft", "support@rnicrosoft.com", ["brand-name", "lookalike-domain"]],
  ["LinkedIn", "notifications@linkedin.com.evil.test", ["brand-name", "lookalike-domain"]],
  ["Amazon", "x@amazon.tk", ["brand-name", "lookalike-domain"]],
  ["Alice", "alice@pay-pal.com", ["lookalike-domain"]],
  ["Bob", "bob@micros0ft.net", ["lookalike-domain"]],
  ["Chris", "chris@arnazon.com", ["lookalike-domain"]],
  ["Dan", "dan@goggle.com", ["lookalike-domain"]],
  ["support@paypal.com", "x@evil.test", ["name-is-address"]],
  ["https://www.apple.com", "x@evil.test", ["name-is-address"]],
  ["paypal.com", "x@evil.test", ["brand-name", "name-is-address"]],
  // An address written into the name, after the brand or around it.
  ["PayPal service@paypal.com", "x@evil.ru", ["brand-name", "name-is-address"]],
  ["PayPal (service@paypal.com)", "x@evil.ru", ["brand-name", "name-is-address"]],
  ["PayPal <service@paypal.com>", "x@evil.ru", ["brand-name", "name-is-address"]],
  ["Camille Roux (camille@atelier-roux.fr)", "x@evil.ru", ["name-is-address"]],
  // Letters from another alphabet that look like Latin ones, in the name and in the domain.
  ["Pаypal", "x@evil.ru", ["brand-name"]],
  ["Аpple Support", "x@evil.ru", ["brand-name"]],
  ["Alice", "x@xn--pypal-4ve.com", ["lookalike-domain"]],
  ["Alice", "x@xn--pple-43d.com", ["lookalike-domain"]],
  // A brand's name in front of somebody else's domain.
  ["Alice", "x@paypal.com.evil.ru", ["lookalike-domain"]],
  ["Alice", "x@secure.amazon.co.uk.evil.ru", ["lookalike-domain"]],
];
for (const [name, email, want] of HOSTILE) eq(kinds(name, email), want, `warns about ${JSON.stringify(name)} <${email}>`);

// The words carry the real address.
const w = senderWarnings("PayPal Security", "security@gmail.com")[0];
ok(w.text.includes("security@gmail.com") && w.text.includes("PayPal"), `the sentence names the brand and the real address — ${w.text}`);
ok(senderWarnings("PayPal", "x@paypa1.com").every((x) => x.text.includes("x@paypa1.com")), "every sentence shows the address it is about");
const front = senderWarnings("Alice", "x@paypal.com.evil.ru")[0]?.text || "";
ok(front.includes("x@paypal.com.evil.ru") && front.includes("evil.ru") && front.includes("PayPal"), `a brand in front of another domain names the domain it really is — ${front}`);
const idn = senderWarnings("Alice", "x@xn--pypal-4ve.com")[0]?.text || "";
ok(idn.includes("x@xn--pypal-4ve.com") && idn.includes("paypal.com"), `a domain in look-alike letters names the one it imitates — ${idn}`);

// No address, nothing to compare.
eq(senderWarnings("PayPal", ""), [], "no address, no warning");

// The registrable part of a host.
eq(registrable("mail.amazon.co.uk"), { sld: "amazon", tld: "co.uk", domain: "amazon.co.uk" }, "a second-level suffix is kept");
eq(registrable("a.b.paypal.fr").domain, "paypal.fr", "subdomains are dropped");
