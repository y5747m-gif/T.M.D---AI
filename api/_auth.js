"use strict";

const crypto = require("crypto");
const OWNER_TOKEN_TTL_SECONDS = 15 * 60;

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aDigest = crypto.createHash("sha256").update(a, "utf8").digest();
  const bDigest = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(aDigest, bDigest);
}

function getBearerToken(req) {
  const header = req.headers?.authorization || "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
}

function createOwnerToken(secret, now = Date.now()) {
  if (typeof secret !== "string" || !secret) return "";
  const payload = Buffer.from(JSON.stringify({
    sub: "owner",
    exp: Math.floor(now / 1000) + OWNER_TOKEN_TTL_SECONDS
  })).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function isOwner(req, now = Date.now()) {
  const token = getBearerToken(req);
  const secret = process.env.OWNER_SECRET || "";
  if (!token || !secret) return false;

  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, suppliedSignature] = parts;
  const expectedSignature = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  if (!safeEqual(suppliedSignature, expectedSignature)) return false;

  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const nowSeconds = Math.floor(now / 1000);
    return claims?.sub === "owner" && Number.isInteger(claims.exp) &&
      claims.exp > nowSeconds && claims.exp <= nowSeconds + OWNER_TOKEN_TTL_SECONDS + 30;
  } catch {
    return false;
  }
}

module.exports = {
  safeEqual,
  getBearerToken,
  createOwnerToken,
  isOwner,
  OWNER_TOKEN_TTL_SECONDS
};
