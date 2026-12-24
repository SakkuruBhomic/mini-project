// public/voice/normalizeRollNumber.js

/**
 * @typedef {{
 *   rollNumber: string | null;
 *   confidence: "high" | "low";
 *   candidates: string[];
 * }} Result
 */

// 26L31A05DJ, 26L31A05D2 and 21A91A0512 share this layout.
const pattern = /^\d{2}[A-Z]\d{2}[A-Z]\d{2}[A-Z0-9]{2}$/;
const layout = "DDLDDLDDXX";

const words = new Map();
[
  "zero oh shunya sunna sunnā शून्य जीरो ज़ीरो సున్నా",
  "one ek okati एक ఒకటి",
  "two do rendu दो రెండు",
  "three teen tin moodu mudu तीन మూడు",
  "four char chaar nalugu चार నాలుగు",
  "five paanch panch aidu ayidu पांच पाँच ఐదు",
  "six chhe che chhah aaru aru छह छः ఆరు",
  "seven saat edu yedu सात ఏడు",
  "eight aath enimidi आठ ఎనిమిది",
  "nine nau nav tommidi tommidhi नौ తొమ్మిది",
].forEach((group, digit) => {
  for (const word of group.split(" ")) words.set(word, String(digit));
});

const letterNames = new Map(Object.entries({
  ay: "A", bee: "B", cee: "C", dee: "D", ee: "E", ef: "F",
  gee: "G", aitch: "H", eye: "I", jay: "J", kay: "K", el: "L",
  em: "M", en: "N", pee: "P", cue: "Q", ar: "R", ess: "S",
  tee: "T", you: "U", vee: "V", ex: "X", why: "Y", zed: "Z", zee: "Z",
}));
const fillers = new Set("uh um uhh umm ah hmm er and my roll number is no".split(" "));
const swaps = new Map(Object.entries({
  A: "8", "8": "A", I: "1", "1": "I", O: "0", "0": "O", B: "3", "3": "B",
}));

// Keep short literal groups (e.g. DJ) intact. In longer runs, try whole
// number words before individual letters. Memoize failed splits.
function splitRun(run) {
  if (words.has(run) || run === "double") return [run];
  if (letterNames.has(run)) return [letterNames.get(run)];
  if (/^[a-z]{1,2}$/.test(run)) return [...run.toUpperCase()];
  if (run.length > 80) return null;
  const failed = new Set();
  function split(i) {
    if (i === run.length) return [];
    if (failed.has(i)) return null;
    for (let size = Math.min(10, run.length - i); size > 0; size--) {
      const part = run.slice(i, i + size);
      const literal = /^[a-z]{1,2}$/.test(part);
      if (!words.has(part) && part !== "double" && !literal) continue;
      const rest = split(i + size);
      if (!rest || (literal && rest[0]?.match(/^[A-Z]$/))) continue;
      return literal ? [...part.toUpperCase(), ...rest] : [part, ...rest];
    }
    failed.add(i);
    return null;
  }
  return split(0);
}

/**
 * Normalizes a verbatim STT transcript into a candidate 10-character roll number.
 *
 * @param {string} transcript
 * @returns {Result}
 */
export function normalizeRollNumber(transcript) {
  const input = transcript.normalize("NFKC").trim()
    .replace(/[०-९౦-౯]/gu, d => String(d.charCodeAt(0) - (d >= "౦" ? 0x0c66 : 0x0966)));
  const compact = input.toUpperCase();
  if (pattern.test(compact)) {
    return { rollNumber: compact, confidence: "high", candidates: [compact] };
  }

  let unclear = false;
  let repeat = false;
  let raw = "";
  const spokenO = new Set();
  const tokens = input.match(/[\p{L}\p{M}\d]+/gu) ?? [];
  for (const [index, token] of tokens.entries()) {
    // A complete final pair can spell a word like Hindi "do" or "ek".
    if (raw.length === 8 && !repeat && index === tokens.length - 1 &&
        /^[a-z0-9]{2}$/i.test(token) && !fillers.has(token.toLowerCase()) &&
        !/^oh$/i.test(token) && !letterNames.has(token.toLowerCase())) {
      raw += token.toUpperCase();
      break;
    }
    if (fillers.has(token.toLowerCase())) continue;
    const parts = (token.match(/\d|[^\d]+/g) ?? []).flatMap(run =>
      /^\d$/.test(run) ? [run] : splitRun(run.toLowerCase()) ?? ["?"]);
    for (const part of parts) {
      if (part === "?") {
        unclear = true;
        repeat = false;
      } else if (part === "double") {
        if (repeat) unclear = true;
        repeat = true;
      } else {
        if (/^o$/i.test(token)) {
          spokenO.add(raw.length);
          if (repeat) spokenO.add(raw.length + 1);
        }
        raw += (words.get(part) ?? part).repeat(repeat ? 2 : 1);
        repeat = false;
      }
    }
  }

  const reject = (candidates) =>
    ({ rollNumber: null, confidence: "low", candidates });
  if (!/\d/.test(raw)) return reject([]);
  if (unclear || repeat || raw.length !== layout.length) return reject([raw]);

  let candidates = [""];
  let guessed = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const slot = layout[i];
    let choices = [ch];
    if (slot === "X" && spokenO.has(i)) {
      // An isolated spoken O in the suffix can also mean zero.
      choices = ["O", "0"];
    } else if (slot !== "X" && (slot === "D") !== /\d/.test(ch)) {
      const replacement = swaps.get(ch);
      if (!replacement) return reject([raw]);
      choices = [replacement];
      if (ch !== "O") guessed = true;
    }
    candidates = candidates.flatMap(prefix => choices.map(c => prefix + c));
  }
  const valid = candidates.filter(candidate => pattern.test(candidate));
  if (valid.length !== 1) return reject(valid.length ? valid : [raw]);
  return { rollNumber: valid[0], confidence: guessed ? "low" : "high", candidates: valid };
}

export default normalizeRollNumber;
