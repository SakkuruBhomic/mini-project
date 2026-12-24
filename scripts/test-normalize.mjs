// scripts/test-normalize.mjs — Unit tests for public/voice/normalizeRollNumber.js
// Run: node scripts/test-normalize.mjs

import assert from "node:assert/strict";
import { normalizeRollNumber } from "../public/voice/normalizeRollNumber.js";

let passed = 0;

function check(label, fn) {
  try {
    fn();
    passed++;
    console.log(`✅ ${label}`);
  } catch (err) {
    console.error(`❌ ${label}`);
    throw err;
  }
}

console.log("\n🔍 Testing normalizeRollNumber (ported from normalizeRollNumber.test.ts) ...\n");

// 1. High-confidence normalizations
const highCases = [
  ["two one A nine one A zero five one two", "21A91A0512"],
  ["26L31A05DJ", "26L31A05DJ"],
  ["26l31a05d2", "26L31A05D2"],
  ["um, my roll number is two six el three one A oh five dee jay", "26L31A05DJ"],
  ["double one A nine one A oh five and-two three", "11A91A0523"],
  ["21 A 91 A o five double 1", "21A91A0511"],
  ["rendu one A nau ek A sunna five okati do", "21A91A0512"],
  ["दो ఒకటి A नौ एक A సున్నా पाँच १౨", "21A91A0512"],
  ["twooneAnineoneAzerofiveonetwo", "21A91A0512"],
  ["26 L31 A05 DJ", "26L31A05DJ"],
  ["21A91A oh5 12", "21A91A0512"],
  ["26 L 31 A 05 DO", "26L31A05DO"],
];

for (const [input, expected] of highCases) {
  check(`normalizes "${input}" -> ${expected}`, () => {
    assert.deepEqual(normalizeRollNumber(input), {
      rollNumber: expected,
      confidence: "high",
      candidates: [expected],
    });
  });
}

// 2. Positional repairs marked as low confidence
for (const input of ["21891A0512", "2IA91A0512", "21A9180512", "21A9100512"]) {
  const expected = input === "21A9100512" ? "21A91O0512" : "21A91A0512";
  check(`marks positional repair as low confidence for "${input}" -> ${expected}`, () => {
    assert.deepEqual(normalizeRollNumber(input), {
      rollNumber: expected,
      confidence: "low",
      candidates: [expected],
    });
  });
}

check('repairs B in a digit slot ("26LB1A05DJ" -> "26L31A05DJ", low)', () => {
  const res = normalizeRollNumber("26LB1A05DJ");
  assert.equal(res.rollNumber, "26L31A05DJ");
  assert.equal(res.confidence, "low");
  assert.deepEqual(res.candidates, ["26L31A05DJ"]);
});

// 3. Ambiguous suffix readings
check('keeps both readings of an isolated suffix O ("26 L 31 A 05 O J")', () => {
  assert.deepEqual(normalizeRollNumber("26 L 31 A 05 O J"), {
    rollNumber: null,
    confidence: "low",
    candidates: ["26L31A05OJ", "26L31A050J"],
  });
});

// 4. Incomplete or uncertain readings
const uncertainCases = [
  ["two one A nine one A zero five one", "21A91A051"],
  ["21A91A0X12", "21A91A0X12"],
  ["21 A 91 A 05 um", "21A91A05"],
  ["21A91A0512 double", "21A91A0512"],
  ["21 A unclear 91 A 05 12", "21A91A0512"],
];

for (const [input, candidate] of uncertainCases) {
  check(`retains incomplete/uncertain reading for "${input}" -> [${candidate}]`, () => {
    assert.deepEqual(normalizeRollNumber(input), {
      rollNumber: null,
      confidence: "low",
      candidates: [candidate],
    });
  });
}

// 5. Rejections
for (const input of ["", "   ", "garbage !!!", "um uh ...", "double"]) {
  check(`rejects ${JSON.stringify(input)} -> []`, () => {
    assert.deepEqual(normalizeRollNumber(input), {
      rollNumber: null,
      confidence: "low",
      candidates: [],
    });
  });
}

// 6. Repo roll-number compatibility checks (23/24/25/26 batches)
for (const repoRoll of ["26L31A05DJ", "26L31A05DK", "25L31A0501", "24L31A0501", "23L31A0501"]) {
  check(`matches repo roll layout for ${repoRoll}`, () => {
    assert.deepEqual(normalizeRollNumber(repoRoll), {
      rollNumber: repoRoll,
      confidence: "high",
      candidates: [repoRoll],
    });
  });
}

console.log(`\n🎉 All ${passed} normalizeRollNumber checks passed!\n`);
