# Quran edition isolation contract

Status: engineering specification; this document does not certify or add any Quran text, recitation audio, riwayah, or tajweed dataset.

## Purpose

Thimar must never combine content or metadata from different Quran editions. An edition is a complete, versioned package, not a display preference.

## Required edition manifest

Every distributable edition must have a manifest containing:

- `edition_id`: immutable identifier.
- `riwayah`: explicit riwayah name.
- `transmission`: the documented transmission route where applicable.
- `script_source`: publisher/source, edition identifier, source URL, and license.
- `text_sha256`: checksum of the exact canonical text asset.
- `ayah_boundary_sha256`: checksum of the ayah-boundary asset.
- `font`: font family, version, source, and license.
- `audio`: reciter, riwayah, source, license, and per-file checksums.
- `tajweed`: rule-data version, source, reviewer, and license.
- `alignment`: text/audio alignment version, provenance, and validation status.
- `review`: qualified reviewer, review date, and approval status.

Unknown or unverified fields must remain explicitly unavailable. They must not be inferred by AI or silently borrowed from another edition.

## Runtime invariants

1. Every Quran screen, audio player, memorization session, test, and correction result receives one explicit `edition_id`.
2. Every loaded text, boundary, audio, font, tajweed, and alignment asset must declare the same `edition_id`.
3. A mismatch blocks the operation and displays an actionable error; there is no fallback to another riwayah.
4. Cached assets are keyed by edition ID, asset version, and checksum. A cache entry from one edition cannot satisfy a request for another.
5. A memorization session records its edition ID at creation. Changing edition requires ending the session and starting a new one.
6. AI services may explain or analyze supplied verified content, but may not generate, repair, or replace Quran text.
7. Tajweed evaluation is a separate result from word recognition. Uncertain predictions are labeled uncertain and are not presented as confirmed errors.
8. Audio is processed locally where supported. Upload and retention require a separate, explicit user action and consent.

## Release gates

An edition must not ship until all of the following pass:

- Source, provenance, and license review for every asset.
- Independent verification of text, diacritics, surah/ayah ordering, and boundaries.
- Qualified review of tajweed metadata.
- Audio recitation and riwayah confirmation.
- Alignment validation against the exact text and audio assets.
- SHA-256 verification after download and before activation.
- Automated negative tests proving that cross-edition assets are rejected.
- Offline download, interruption, resume, and corruption tests.
- A visible edition label in the reader and session summary.

## Minimum automated negative tests

- Request audio from edition B while session edition is A: reject.
- Request tajweed data from edition B while text edition is A: reject.
- Replace a cached file with a different checksum: reject and redownload.
- Change edition during an active memorization session: require session restart.
- Missing license or reviewer approval: block release.
- Missing alignment: allow reading only if the text package itself is approved; disable alignment-dependent scoring.

## Release status vocabulary

Use only these states:

- `draft`: metadata incomplete.
- `source_verified`: source and license checked.
- `content_reviewed`: text/boundaries reviewed.
- `audio_reviewed`: audio and riwayah reviewed.
- `alignment_validated`: alignment tested against the same edition.
- `approved`: all applicable release gates passed.

No edition should be described as supported merely because its name appears in a selector.
