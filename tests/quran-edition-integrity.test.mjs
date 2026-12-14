import test from "node:test";
import assert from "node:assert/strict";
import {
  EditionIntegrityError,
  assertEditionMatch,
  validateEditionManifest,
  getEditionCacheKey,
  canEnableAlignmentScoring
} from "../src/quran/edition-integrity.js";

const manifest = () => ({
  edition_id: "hafs-v1",
  riwayah: "Hafs",
  assets: {
    text: { edition_id: "hafs-v1", sha256: "text-hash" },
    ayah_boundaries: { edition_id: "hafs-v1", sha256: "bounds-hash" },
    alignment: { edition_id: "hafs-v1", status: "validated" }
  }
});

test("accepts assets pinned to the session edition", () => {
  assert.equal(assertEditionMatch("hafs-v1", {
    text: { edition_id: "hafs-v1" },
    audio: { edition_id: "hafs-v1" }
  }), true);
});

test("rejects an audio asset from another riwayah", () => {
  assert.throws(
    () => assertEditionMatch("hafs-v1", { audio: { edition_id: "warsh-v1" } }),
    (error) => error instanceof EditionIntegrityError && error.code === "CROSS_EDITION_ASSET"
  );
});

test("rejects assets without an edition identity", () => {
  assert.throws(
    () => assertEditionMatch("hafs-v1", { tajweed: {} }),
    (error) => error.code === "MISSING_ASSET_EDITION"
  );
});

test("requires verified text and ayah boundary checksums", () => {
  assert.equal(validateEditionManifest(manifest()).valid, true);
  const incomplete = manifest();
  delete incomplete.assets.ayah_boundaries;
  assert.throws(() => validateEditionManifest(incomplete), (error) => error.code === "INCOMPLETE_CORE_ASSETS");
});

test("blocks alignment scoring until alignment is validated for the same edition", () => {
  const item = manifest();
  assert.equal(canEnableAlignmentScoring(item), true);
  item.assets.alignment.edition_id = "warsh-v1";
  assert.equal(canEnableAlignmentScoring(item), false);
  assert.throws(() => validateEditionManifest(item), (error) => error.code === "CROSS_EDITION_MANIFEST");
});

test("cache identity includes edition, version, and checksum", () => {
  const a = getEditionCacheKey({ editionId: "hafs-v1", assetName: "audio", version: "2", sha256: "abc" });
  const b = getEditionCacheKey({ editionId: "warsh-v1", assetName: "audio", version: "2", sha256: "abc" });
  assert.notEqual(a, b);
  assert.throws(() => getEditionCacheKey({ editionId: "hafs-v1" }), (error) => error.code === "INVALID_CACHE_IDENTITY");
});
