"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const zlib = require("node:zlib");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

/* Minimal read-only zip parser (central directory based) for the
 * shipped APKs — enough to check entry alignment and inflate the
 * compiled resource entries without any dependency. */
function readZip(bytes) {
  const eocd = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd > 0, "zip EOCD not found");
  const count = bytes.readUInt16LE(eocd + 10);
  const cdSize = bytes.readUInt32LE(eocd + 12);
  const cdOff = bytes.readUInt32LE(eocd + 16);
  assert.ok(
    bytes.subarray(cdOff - 16, cdOff).equals(Buffer.from("APK Sig Block 42")),
    "APK Signature Scheme v2 block must immediately precede the central directory");

  const entries = new Map();
  let pos = cdOff;
  for (let i = 0; i < count; i++) {
    assert.equal(bytes.readUInt32LE(pos), 0x02014b50, "central directory signature");
    const method = bytes.readUInt16LE(pos + 10);
    const csize = bytes.readUInt32LE(pos + 20);
    const nlen = bytes.readUInt16LE(pos + 28);
    const elen = bytes.readUInt16LE(pos + 30);
    const clen = bytes.readUInt16LE(pos + 32);
    const lhOff = bytes.readUInt32LE(pos + 42);
    const name = bytes.subarray(pos + 46, pos + 46 + nlen).toString("utf8");

    const lnlen = bytes.readUInt16LE(lhOff + 26);
    const lelen = bytes.readUInt16LE(lhOff + 28);
    const dataOff = lhOff + 30 + lnlen + lelen;
    const raw = bytes.subarray(dataOff, dataOff + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    entries.set(name, { method, dataOff, data });
    pos += 46 + nlen + elen + clen;
  }
  assert.equal(pos, cdOff + cdSize, "central directory walk must end exactly at EOCD");
  return entries;
}

const argb = (hex) => {
  const v = Buffer.alloc(4);
  v.writeUInt32LE(parseInt(hex, 16));
  return v;
};

const APKS = ["Aso-AI.apk", "Aso-AI-Control.apk"];

test("shipped APKs are zipaligned: stored resources.arsc sits on a 4-byte boundary", () => {
  for (const name of APKS) {
    const entries = readZip(fs.readFileSync(path.join(ROOT, name)));
    const arsc = entries.get("resources.arsc");
    assert.ok(arsc, `${name}: resources.arsc missing`);
    assert.equal(arsc.method, 0, `${name}: resources.arsc must be stored, not deflated`);
    assert.equal(arsc.dataOff % 4, 0,
      `${name}: resources.arsc data offset ${arsc.dataOff} is not 4-byte aligned ` +
      "(misaligned arsc makes Android reject the install as an invalid package)");
  }
});

test("shipped APKs carry the 2.5.4 / code 13 binary manifest", () => {
  for (const name of APKS) {
    const entries = readZip(fs.readFileSync(path.join(ROOT, name)));
    const manifest = entries.get("AndroidManifest.xml").data;
    assert.ok(manifest.includes(Buffer.from("2.5.4", "utf16le")),
      `${name}: versionName 2.5.4 missing from binary manifest`);
    assert.ok(!manifest.includes(Buffer.from("2.5.3", "utf16le")),
      `${name}: stale versionName 2.5.3 still in binary manifest`);
    assert.ok(!manifest.includes(Buffer.from("2.5.4", "utf8")),
      `${name}: versionName patched into the wrong (utf8) pool copy`);
  }
});

test("launcher icon is the website green octopus, with no gold-star leftovers", () => {
  const goldInts = ["FFE8C766", "FFF6DA", "FFEFD284", "FFD9B45C", "8CE8C766", "FF151412"];
  for (const name of APKS) {
    const entries = readZip(fs.readFileSync(path.join(ROOT, name)));
    const foreground = entries.get("res/Qr.xml").data;
    // Nine octopus paths (dome + 8 arms) as one long polyline each.
    const pathCount = foreground.toString("latin1").split("pathData").length - 1;
    assert.ok(foreground.includes(Buffer.from(",47.1L28.5,49.3")),
      `${name}: octopus arm pathData missing from launcher foreground`);
    assert.ok(!foreground.includes(Buffer.from("M54,34.2")),
      `${name}: old gold-star pathData still in launcher foreground`);
    assert.ok(pathCount >= 1, `${name}: foreground has no pathData strings`);
    // Depth-tone arm colours from the website mark must be present.
    for (const shade of ["FF0A6B5C", "FF0E8A6E", "FF12AE88"]) {
      assert.ok(foreground.includes(argb(shade)),
        `${name}: octopus shade ${shade} missing from launcher foreground`);
    }
    // Dome gradient stops are the abyss-teal ramp, backdrop is deep green.
    const dome = entries.get("res/Fd.xml").data;
    for (const stop of ["FF25D3AC", "FF109676", "FF0B7A6B"]) {
      assert.ok(dome.includes(argb(stop)), `${name}: dome gradient stop ${stop} missing`);
    }
    const backdrop = entries.get("res/RV.xml").data;
    assert.ok(backdrop.includes(argb("FF0C332B")) && backdrop.includes(argb("FF04100D")),
      `${name}: backdrop gradient is not the deep-green website ramp`);
    // No gold colour ints survive anywhere in the compiled resources.
    for (const [entryName, entry] of entries) {
      if (!entryName.startsWith("res/") && entryName !== "resources.arsc") continue;
      for (const gold of goldInts) {
        assert.ok(!entry.data.includes(argb(gold)),
          `${name}:${entryName} still contains gold colour ${gold}`);
      }
    }
    // Notification icon is a white octopus silhouette, not the old star.
    const notif = entries.get("res/vO.xml").data;
    assert.ok(notif.includes(argb("FFFFFFFF")), `${name}: notification icon is not white`);
    assert.ok(!notif.includes(Buffer.from("M12,4.5")),
      `${name}: old notification star still present`);
  }
});

test("Gradle source drawables match the shipped octopus vectors", () => {
  const foreground = fs.readFileSync(
    path.join(ROOT, "android-app/app/src/main/res/drawable/ic_launcher_foreground.xml"), "utf8");
  assert.match(foreground, /#FF0A6B5C/, "source foreground uses the back-arm shade");
  assert.match(foreground, /#FF25D3AC/, "source dome gradient starts at the website top teal");
  assert.doesNotMatch(foreground, /E8C766|gold|M54,34\.2/,
    "source foreground must not fall back to the gold star artwork");
  const background = fs.readFileSync(
    path.join(ROOT, "android-app/app/src/main/res/drawable/ic_launcher_background.xml"), "utf8");
  assert.match(background, /#FF0C332B/);
  assert.match(background, /#FF04100D/);
  const notification = fs.readFileSync(
    path.join(ROOT, "android-app/app/src/main/res/drawable/ic_notification.xml"), "utf8");
  assert.match(notification, /android:fillColor="#FFFFFFFF"/);
  assert.doesNotMatch(notification, /strokeWidth/,
    "notification silhouette must be filled, not the old stroked ring");
});

test("shipped APKs are dual-signed (v1 JAR + v2) with a well-formed v2 signer block", () => {
  for (const name of APKS) {
    const bytes = fs.readFileSync(path.join(ROOT, name));
    const entries = readZip(bytes);
    for (const sigFile of ["META-INF/MANIFEST.MF", "META-INF/CERT.SF", "META-INF/CERT.RSA"]) {
      assert.ok(entries.has(sigFile), `${name}: v1 signature file ${sigFile} missing`);
    }
    const mf = entries.get("META-INF/MANIFEST.MF").data.toString("utf8");
    assert.match(mf, /Manifest-Version: 1\.0/, `${name}: v1 manifest header missing`);
    const sf = entries.get("META-INF/CERT.SF").data.toString("utf8");
    assert.match(sf, /SHA-256-Digest-Manifest:/, `${name}: v1 SF manifest digest missing`);
    assert.match(sf, /SHA-256-Digest:/, `${name}: v1 SF entry digests missing`);
    assert.ok(!sf.includes("SHA256-Digest"),
      `${name}: nonstandard SHA256-Digest attribute name (apksig needs SHA-256-Digest)`);
    // v2 pair value must be lp(signers) wrapping exactly one lp(signerBlock)
    // — the wrapping apksig requires ("Malformed signer block" otherwise).
    const eocd = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const cdOff = bytes.readUInt32LE(eocd + 16);
    const size2 = Number(bytes.readBigUInt64LE(cdOff - 24));
    const blockStart = cdOff - (size2 + 8);
    let v2Value = null;
    for (let pos = blockStart + 8; pos < cdOff - 24;) {
      const pairLen = Number(bytes.readBigUInt64LE(pos));
      const pairId = bytes.readUInt32LE(pos + 8);
      if (pairId === 0x7109871a) v2Value = bytes.subarray(pos + 12, pos + 8 + pairLen);
      pos += 8 + pairLen;
    }
    assert.ok(v2Value, `${name}: v2 signing pair not found`);
    const signersLen = v2Value.readUInt32LE(0);
    assert.equal(signersLen, v2Value.length - 4,
      `${name}: v2 value is not a length-prefixed signers sequence`);
    const signerLen = v2Value.readUInt32LE(4);
    assert.equal(4 + signerLen, signersLen,
      `${name}: signers sequence must contain exactly one signer block`);
  }
});
