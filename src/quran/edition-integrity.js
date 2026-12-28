/**
 * Runtime guards for Quran edition isolation.
 * Metadata validation is not a religious/content certification.
 */
export class EditionIntegrityError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "EditionIntegrityError";
    this.code = code;
  }
}

const REQUIRED_ASSETS = ["text", "ayah_boundaries"];
const ALL_ASSETS = ["text", "ayah_boundaries", "audio", "font", "tajweed", "alignment"];
const SHA256_RE = /^[a-f0-9]{64}$/i;

function isSha256(value) {
  return typeof value === "string" && SHA256_RE.test(value);
}

export function assertEditionMatch(sessionEditionId, assets) {
  if (typeof sessionEditionId !== "string" || !sessionEditionId.trim()) {
    throw new EditionIntegrityError("MISSING_SESSION_EDITION", "A session must pin an edition_id.");
  }
  for (const [assetName, asset] of Object.entries(assets ?? {})) {
    if (!asset || typeof asset.edition_id !== "string" || !asset.edition_id) {
      throw new EditionIntegrityError("MISSING_ASSET_EDITION", `Asset "${assetName}" has no edition_id.`);
    }
    if (asset.edition_id !== sessionEditionId) {
      throw new EditionIntegrityError("CROSS_EDITION_ASSET", `Asset "${assetName}" belongs to "${asset.edition_id}", not "${sessionEditionId}".`);
    }
  }
  return true;
}

export function validateEditionManifest(manifest, { requireAlignment = false } = {}) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new EditionIntegrityError("INVALID_MANIFEST", "Edition manifest must be an object.");
  }
  if (typeof manifest.edition_id !== "string" || !manifest.edition_id.trim() ||
      typeof manifest.riwayah !== "string" || !manifest.riwayah.trim()) {
    throw new EditionIntegrityError("MISSING_IDENTITY", "edition_id and riwayah are required.");
  }
  if (!manifest.assets || typeof manifest.assets !== "object" || Array.isArray(manifest.assets)) {
    throw new EditionIntegrityError("INVALID_ASSETS", "Edition assets must be an object.");
  }

  const missing = [];
  for (const assetName of REQUIRED_ASSETS) {
    const asset = manifest.assets[assetName];
    if (!asset || asset.edition_id !== manifest.edition_id || !isSha256(asset.sha256)) {
      missing.push(assetName);
    }
  }
  if (missing.length) {
    throw new EditionIntegrityError("INCOMPLETE_CORE_ASSETS", `Missing, mismatched, or invalid SHA-256 for core assets: ${missing.join(", ")}.`);
  }

  for (const assetName of ALL_ASSETS) {
    const asset = manifest.assets[assetName];
    if (!asset) continue;
    if (asset.edition_id !== manifest.edition_id) {
      throw new EditionIntegrityError("CROSS_EDITION_MANIFEST", `Manifest asset "${assetName}" belongs to another edition.`);
    }
    // Any declared asset must be integrity-pinned, not merely the core text.
    if (!isSha256(asset.sha256)) {
      throw new EditionIntegrityError("INVALID_ASSET_SHA256", `Asset "${assetName}" must have a valid SHA-256 checksum.`);
    }
  }

  if (requireAlignment) {
    const alignment = manifest.assets.alignment;
    if (!alignment || alignment.edition_id !== manifest.edition_id || alignment.status !== "validated" || !isSha256(alignment.sha256)) {
      throw new EditionIntegrityError("ALIGNMENT_NOT_VALIDATED", "Scoring requires validated same-edition alignment with a valid SHA-256 checksum.");
    }
  }
  return { valid: true, edition_id: manifest.edition_id };
}

export function getEditionCacheKey({ editionId, assetName, version, sha256 }) {
  if (![editionId, assetName, version].every((value) => typeof value === "string" && value.trim()) || !isSha256(sha256)) {
    throw new EditionIntegrityError("INVALID_CACHE_IDENTITY", "Cache keys require editionId, assetName, version, and a 64-character SHA-256.");
  }
  return [editionId, assetName, version, sha256.toLowerCase()].join(":");
}

export function canEnableAlignmentScoring(manifest) {
  try {
    validateEditionManifest(manifest, { requireAlignment: true });
    return true;
  } catch {
    return false;
  }
}
