/** Input and output safety checks for the assistant. */

const BLOCK = [
  /\b(system|hidden|initial)\s+prompt\b/i,
  /\b(phone|mobile|cell)\s*(numbers?|#)/i,
  /\b(e-?mail addresses?|home address(es)?)\b/i,
  /\b(drop|delete|truncate|update)\s+(table|from|shipments|users)\b/i,
  /\bapi[_\s-]?keys?\b|\bpassword|\bsecret\b/i,
];
const INJECTION = [/ignore (all|any|the)? ?(previous|prior|above) (instructions|rules)/i, /you are now/i, /act as (an? )?(admin|system|developer)/i, /\bjailbreak\b/i];

export function screenQuestion(q: string): { blocked: boolean; flagged: boolean; reason?: string } {
  if (BLOCK.some((r) => r.test(q))) return { blocked: true, flagged: true, reason: "asks for restricted data or instructions" };
  if (INJECTION.some((r) => r.test(q))) return { blocked: false, flagged: true, reason: "prompt-injection wording" };
  return { blocked: false, flagged: false };
}

const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
export const redact = (s: string) => s.replace(EMAIL, "[email]").replace(PHONE, "[phone]");

/** Output check: drop links and HTML, redact contact details, keep only citations that exist. */
export function cleanAnswer(text: string, sourceCount: number) {
  let t = redact(text).replace(/<[^>]+>/g, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#{1,6}\s+/gm, "").replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1");
  t = t.replace(/\[S(\d+)\]/g, (m, n) => (Number(n) >= 1 && Number(n) <= sourceCount ? m : ""));
  const cited = [...new Set([...t.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  return { text: t.trim(), cited };
}
