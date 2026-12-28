import test from "node:test";
import assert from "node:assert/strict";
import {
  EditionIntegrityError,
  assertEditionMatch,
  validateEditionManifest,
  getEditionCacheKey,
  canEnableAlignmentScoring
} from "../src/quran/edition-integrity.js";

const hashText = "a".repeat(64);
const hashBounds = "b".repeat(64);
const hashAlignment = "c".repeat(64);
const manifest = () => ({
  edition_id: "hafs-v1",
  riwayah: "Hafs",
  assets: {
    text: { edition_id: "hafs-v1", sha256: hashText },
    ayah_boundaries: { edition_id: "hafs-v1", sha256: hashBounds },
    alignment: { edition_id: "hafs-v1", status: "validated", sha256: hashAlignment }
  }
});

test("accepts assets pinned to the session edition", () => {
  assert.equal(assertEditionMatch("hafs-v1", {
    text: { edition_id: "hafs-v1" }, audio: { edition_id: "hafs-v1" }
  }), true);
});
test("rejects an audio asset from another riwayah", () => {
  assert.throws(() => assertEditionMatch("hafs-v1", { audio: { edition_id: "warsh-v1" } }),
    (error) => error instanceof EditionIntegrityError && error.code === "CROSS_EDITION_ASSET");
});
test("rejects assets without an edition identity", () => {
  assert.throws(() => assertEditionMatch("hafs-v1", { tajweed: {} }),
    (error) => error.code === "MISSING_ASSET_EDITION");
});
test("requires core asset checksums to be valid SHA-256 hex", () => {
  assert.equal(validateEditionManifest(manifest()).valid, true);
  const incomplete = manifest();
  delete incomplete.assets.ayah_boundaries;
  assert.throws(() => validateEditionManifest(incomplete), (error) => error.code === "INCOMPLETE_CORE_ASSETS");
  const malformed = manifest();
  malformed.assets.text.sha256 = "text-hash";
  assert.throws(() => validateEditionManifest(malformed), (error) => error.code === "INCOMPLETE_CORE_ASSETS");
});
test("blocks alignment scoring until same-edition alignment has validated checksum", () => {
  const item = manifest();
  assert.equal(canEnableAlignmentScoring(item), true);
  item.assets.alignment.edition_id = "warsh-v1";
  assert.equal(canEnableAlignmentScoring(item), false);
  assert.throws(() => validateEditionManifest(item), (error) => error.code === "CROSS_EDITION_MANIFEST");
  const noHash = manifest();
  delete noHash.assets.alignment.sha256;
  assert.equal(canEnableAlignmentScoring(noHash), false);
});
test("cache identity includes edition, version, and valid checksum", () => {
  const a = getEditionCacheKey({ editionId: "hafs-v1", assetName: "audio", version: "2", sha256: hashText });
  const b = getEditionCacheKey({ editionId: "warsh-v1", assetName: "audio", version: "2", sha256: hashText });
  assert.notEqual(a, b);
  assert.throws(() => getEditionCacheKey({ editionId: "hafs-v1" }), (error) => error.code === "INVALID_CACHE_IDENTITY");
  assert.throws(() => getEditionCacheKey({ editionId: "hafs-v1", assetName: "audio", version: "2", sha256: "bad" }),
    (error) => error.code === "INVALID_CACHE_IDENTITY");
});
test("rejects optional assets declared without a checksum", () => {
  const item = manifest();
  item.assets.audio = { edition_id: "hafs-v1" };
  assert.throws(() => validateEditionManifest(item),
    (error) => error.code === "INVALID_ASSET_SHA256");
});
test("rejects optional assets with malformed checksums", () => {
  const item = manifest();
  item.assets.font = { edition_id: "hafs-v1", sha256: "not-a-sha256" };
  assert.throws(() => validateEditionManifest(item),
    (error) => error.code === "INVALID_ASSET_SHA256");
});
