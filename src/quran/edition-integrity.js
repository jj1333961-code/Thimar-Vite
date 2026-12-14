/**
 * Runtime guards for Quran edition isolation.
 * This module validates metadata only; it does not certify Quran content.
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

export function assertEditionMatch(sessionEditionId, assets) {
  if (typeof sessionEditionId !== "string" || !sessionEditionId.trim()) {
    throw new EditionIntegrityError("MISSING_SESSION_EDITION", "A session must pin an edition_id.");
  }
  for (const [assetName, asset] of Object.entries(assets ?? {})) {
    if (!asset || typeof asset.edition_id !== "string" || !asset.edition_id) {
      throw new EditionIntegrityError("MISSING_ASSET_EDITION", `Asset "${assetName}" has no edition_id.`);
    }
    if (asset.edition_id !== sessionEditionId) {
      throw new EditionIntegrityError(
        "CROSS_EDITION_ASSET",
        `Asset "${assetName}" belongs to "${asset.edition_id}", not "${sessionEditionId}".`
      );
    }
  }
  return true;
}

export function validateEditionManifest(manifest, { requireAlignment = false } = {}) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new EditionIntegrityError("INVALID_MANIFEST", "Edition manifest must be an object.");
  }
  if (!manifest.edition_id || !manifest.riwayah) {
    throw new EditionIntegrityError("MISSING_IDENTITY", "edition_id and riwayah are required.");
  }

  const missing = [];
  for (const assetName of REQUIRED_ASSETS) {
    const asset = manifest.assets?.[assetName];
    if (!asset || asset.edition_id !== manifest.edition_id || !asset.sha256) {
      missing.push(assetName);
    }
  }
  if (missing.length) {
    throw new EditionIntegrityError("INCOMPLETE_CORE_ASSETS", `Missing or mismatched core assets: ${missing.join(", ")}.`);
  }

  for (const assetName of ALL_ASSETS) {
    const asset = manifest.assets?.[assetName];
    if (asset && asset.edition_id !== manifest.edition_id) {
      throw new EditionIntegrityError("CROSS_EDITION_MANIFEST", `Manifest asset "${assetName}" belongs to another edition.`);
    }
  }

  if (requireAlignment) {
    const alignment = manifest.assets?.alignment;
    if (!alignment || alignment.edition_id !== manifest.edition_id || alignment.status !== "validated") {
      throw new EditionIntegrityError("ALIGNMENT_NOT_VALIDATED", "Alignment-dependent scoring is disabled until same-edition alignment is validated.");
    }
  }
  return { valid: true, edition_id: manifest.edition_id };
}

export function getEditionCacheKey({ editionId, assetName, version, sha256 }) {
  if (![editionId, assetName, version, sha256].every((value) => typeof value === "string" && value.trim())) {
    throw new EditionIntegrityError("INVALID_CACHE_IDENTITY", "Cache keys require editionId, assetName, version, and sha256.");
  }
  return [editionId, assetName, version, sha256].join(":");
}

export function canEnableAlignmentScoring(manifest) {
  try {
    validateEditionManifest(manifest, { requireAlignment: true });
    return true;
  } catch {
    return false;
  }
}
