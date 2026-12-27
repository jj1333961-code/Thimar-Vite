# HisnLabs Tajweed v2 — Prototype Notice

Thimar includes an **experimental prototype** integration of the HisnLabs Tajweed v2 model
(`src/lib/tajweedV2/` and `src/components/dashboard/TajweedV2Prototype.tsx`). It is for
self-study and reference only. It does not replace Thimar's recitation engine and does
not certify a reciter.

## Model and code

- Name: HisnLabs Tajweed v2
- Author: HisnLabs (HISNLABS CYBER AI - FZCO, UAE)
- Code: https://github.com/HisnLabs/tajweed
- Weights: https://huggingface.co/Hisnlabs/tajweed-v2
- Pinned revision: `b3b0503d32b4d9a8a0447880b4564fd3e9d69c15`
- License: **Apache-2.0** — full text at `licenses/tajweed-v2-LICENSE.txt`
- Model file used: `onnx/model-int8.onnx`
  - Size: 23,173,931 bytes
  - SHA-256: `79cca1a2fc7ef81e325a3071a5f26cfec69203ef2c63177549065cdc1022c373`

The application downloads the ONNX file from Hugging Face on first use, verifies its
size and SHA-256, and stores it in the browser Cache Storage. The file is not bundled
in the application package.

## Changes

- `src/lib/tajweedV2/mel.ts`: TypeScript port of Whisper 80-bin log-mel feature
  extraction (same recipe as faster-whisper).
- `src/lib/tajweedV2/phonemes.ts`: phoneme list and CTC greedy decode.
- `src/lib/tajweedV2/engine.ts`: ONNX Runtime Web session, download/verify/cache,
  16 kHz resampling.
- `src/lib/tajweedV2/config.reference.json`: unmodified copy of upstream `config.json`
  for reference.
- The upstream Python rule engine (`imam.py`) and phonetizer (`quran-transcript`) are
  **not** ported in this prototype.

## Upstream components

- Base encoder: tarteel-ai/whisper-base-ar-quran (Apache-2.0)
- Teacher labels: obadx/muaalem-model-v3_2 (MIT)
- Phonetizer: quran-transcript (MIT)
- Inference reference: safisaf5/tajweed / HisnLabs (Apache-2.0)

## Intended use and limits

- Learning aid for self-study and review. It can be wrong (about 4–9% of correctly
  recited words get a remark according to the upstream model card).
- Not for certifying a reciter (ijāza), grading exams, or replacing a qualified
  teacher.
- One āyah or one phrase per call, up to 30 seconds.
- The prototype displays the heard phonetic script only; per-word tajweed remarks
  require porting the upstream rule engine later.
