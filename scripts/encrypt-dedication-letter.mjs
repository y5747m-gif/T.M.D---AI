#!/usr/bin/env node
/*
 * Encrypts the private family letter into dedication-letter.enc.json.
 *
 * Usage:
 *   DEDICATION_CODE="your family code" node scripts/encrypt-dedication-letter.mjs private/dedication-letter.json
 *
 * - The plain input file is intentionally git-ignored (see .gitignore).
 * - The code is only read from the environment, never written to disk.
 * - The output contains ciphertext only; revisiting this command with a new
 *   letter or a new code replaces the committed payload safely.
 */

import { createRequire } from "node:module";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const lock = require("../dedication-lock.js");

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_INPUT = "private/dedication-letter.json";
const DEFAULT_OUTPUT = "dedication-letter.enc.json";

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index !== -1 ? process.argv[index + 1] : "";
}

const inputArg = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : DEFAULT_INPUT;
const inputPath = resolve(ROOT, inputArg);
const outputPath = resolve(ROOT, argValue("--out") || DEFAULT_OUTPUT);
const code = argValue("--code") || process.env.DEDICATION_CODE || "";

if (!lock.normalizeCode(code)) {
  console.error("Missing code. Set DEDICATION_CODE (or pass --code) before running this script.");
  process.exit(1);
}

if (!existsSync(inputPath)) {
  console.error(`Letter file not found: ${inputArg}`);
  console.error("Create a JSON file shaped like:");
  console.error('  {"title":"إلى عيلتي","members":[{"name":"بابا","paragraphs":["..."]}]}');
  process.exit(1);
}

let letter;
try {
  letter = JSON.parse(readFileSync(inputPath, "utf8"));
} catch (error) {
  console.error(`Letter file is not valid JSON: ${error.message}`);
  process.exit(1);
}

if (!lock.isValidLetter(letter)) {
  console.error("Letter does not match the expected shape (title + 1..8 members, each with 1..6 paragraphs).");
  process.exit(1);
}

const payload = await lock.encryptLetter(letter, code);
const serialized = `${JSON.stringify(payload)}\n`;
writeFileSync(outputPath, serialized, "utf8");

const plaintextBytes = Buffer.byteLength(JSON.stringify(letter), "utf8");
console.log(`Encrypted ${letter.members.length} section(s), ${plaintextBytes} bytes of text.`);
console.log(`Wrote ${DEFAULT_OUTPUT} (${Buffer.byteLength(serialized, "utf8")} bytes, ${payload.iterations} PBKDF2 rounds).`);
console.log("The code and the letter text were not written anywhere.");
