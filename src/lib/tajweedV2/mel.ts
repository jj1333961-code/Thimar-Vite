/*
 * Whisper 80-bin log-mel — نقل TypeScript لوصفة faster-whisper
 * (feature_extractor.py) التي يستخدمها HisnLabs Tajweed v2.
 *
 * نفس الخطوات: نافذة Hann (400)، STFT مركزية بـ reflect padding (200)،
 * قدرة الطيف، مرشّحات mel بمقياس Slaney، log10 مع قصّ عند 1e-10،
 * ثم max(x, max-8) و(x+4)/4.
 */

export const TAJWEED_SAMPLE_RATE = 16000;
export const TAJWEED_N_FFT = 400;
export const TAJWEED_HOP = 160;
export const TAJWEED_N_MELS = 80;
/** أقصى عدد إطارات يقبله النموذج (30 ثانية). */
export const TAJWEED_MAX_MEL_FRAMES = 3000;

const BINS = TAJWEED_N_FFT / 2 + 1; // 201

const WINDOW = (() => {
  const win = new Float64Array(TAJWEED_N_FFT);
  for (let n = 0; n < TAJWEED_N_FFT; n += 1) {
    win[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / TAJWEED_N_FFT);
  }
  return win;
})();

/** جداول جيب/جيب التمام لتحويل فورييه الحقيقي (201 ترددًا × 400 عيّنة). */
const COS_TABLE = (() => {
  const table = new Float32Array(BINS * TAJWEED_N_FFT);
  for (let k = 0; k < BINS; k += 1) {
    for (let n = 0; n < TAJWEED_N_FFT; n += 1) {
      table[k * TAJWEED_N_FFT + n] = Math.cos((2 * Math.PI * k * n) / TAJWEED_N_FFT);
    }
  }
  return table;
})();
const SIN_TABLE = (() => {
  const table = new Float32Array(BINS * TAJWEED_N_FFT);
  for (let k = 0; k < BINS; k += 1) {
    for (let n = 0; n < TAJWEED_N_FFT; n += 1) {
      table[k * TAJWEED_N_FFT + n] = Math.sin((2 * Math.PI * k * n) / TAJWEED_N_FFT);
    }
  }
  return table;
})();

function hzToSlaneyMel(freq: number): number {
  const fSp = 200 / 3;
  const minLogHz = 1000;
  const minLogMel = minLogHz / fSp;
  const logStep = Math.log(6.4) / 27;
  if (freq < minLogHz) return freq / fSp;
  return minLogMel + Math.log(freq / minLogHz) / logStep;
}

function melToHz(mel: number): number {
  const fSp = 200 / 3;
  const minLogHz = 1000;
  const minLogMel = minLogHz / fSp;
  const logStep = Math.log(6.4) / 27;
  if (mel < minLogMel) return mel * fSp;
  return minLogHz * Math.exp(logStep * (mel - minLogMel));
}

/** مرشّحات mel بالشكل [80, 201] بمقياس Slaney (مطابقة faster-whisper). */
export const TAJWEED_MEL_FILTERS = (() => {
  const maxMel = 45.245640471924965;
  const freqs = new Float64Array(TAJWEED_N_MELS + 2);
  for (let i = 0; i < freqs.length; i += 1) {
    const mel = (maxMel * i) / (TAJWEED_N_MELS + 1);
    freqs[i] = melToHz(mel);
  }
  const fftFreqs = new Float64Array(BINS);
  for (let k = 0; k < BINS; k += 1) {
    fftFreqs[k] = (TAJWEED_SAMPLE_RATE * k) / TAJWEED_N_FFT;
  }
  const filters = new Float32Array(TAJWEED_N_MELS * BINS);
  for (let m = 0; m < TAJWEED_N_MELS; m += 1) {
    const lowerWidth = freqs[m + 1] - freqs[m];
    const upperWidth = freqs[m + 2] - freqs[m + 1];
    const enorm = 2 / (freqs[m + 2] - freqs[m]);
    for (let k = 0; k < BINS; k += 1) {
      const lower = (fftFreqs[k] - freqs[m]) / lowerWidth;
      const upper = (freqs[m + 2] - fftFreqs[k]) / upperWidth;
      const weight = Math.max(0, Math.min(lower, upper)) * enorm;
      filters[m * BINS + k] = weight;
    }
  }
  return filters;
})();

/** مرجع اختبار مساعد: التحويل العكسي لمقياس Slaney. */
export function slaneyMelOf(freq: number): number {
  return hzToSlaneyMel(freq);
}

/** عدد إطارات mel لطول صوت معيّن بعد بتر الإطار الأخير. */
export function tajweedMelFrameCount(sampleCount: number): number {
  // length يشمل center padding (400)؛ n_frames = 1 + (length-400)/160؛
  // ثم تُحذف آخر إطار في magnitudes. يساوي floor(N / 160).
  return Math.floor(sampleCount / TAJWEED_HOP);
}

/** يضيف صمتًا 0.4 ث قبل الصوت وبعده كما في inference.py. */
export function padTajweedAudio(audio: Float32Array, leadSeconds = 0.4): Float32Array {
  const lead = Math.round(TAJWEED_SAMPLE_RATE * leadSeconds);
  const out = new Float32Array(audio.length + lead * 2);
  out.set(audio, lead);
  return out;
}

function reflectIndex(index: number, length: number): number {
  if (index < 0) return -index;
  if (index >= length) return 2 * length - 2 - index;
  return index;
}

/**
 * يحسب مصفوفة log-mel بالشكل [frames, 80] (صفّ لكل إطار زمني).
 * الإطارات زوجية وحدّها 3000 كما يشترط النموذج.
 */
export function whisperLogMel80(audio: Float32Array): { data: Float32Array; frames: number } {
  const padded = padTajweedAudio(audio);
  const length = padded.length;
  const totalFrames = Math.floor(length / TAJWEED_HOP); // = frames بعد حذف آخر إطار
  const frames = Math.min(TAJWEED_MAX_MEL_FRAMES, totalFrames - (totalFrames % 2));
  if (frames <= 0) return { data: new Float32Array(0), frames: 0 };

  const half = TAJWEED_N_FFT / 2;
  const frame = new Float64Array(TAJWEED_N_FFT);
  const power = new Float64Array(BINS);
  const data = new Float32Array(frames * TAJWEED_N_MELS);

  for (let t = 0; t < frames; t += 1) {
    const start = t * TAJWEED_HOP; // موضع النافذة في المصفوفة المبطّنة بـ center padding
    for (let n = 0; n < TAJWEED_N_FFT; n += 1) {
      const source = reflectIndex(start + n - half, length);
      frame[n] = padded[source] * WINDOW[n];
    }
    for (let k = 0; k < BINS; k += 1) {
      const offset = k * TAJWEED_N_FFT;
      let re = 0;
      let im = 0;
      for (let n = 0; n < TAJWEED_N_FFT; n += 1) {
        const value = frame[n];
        re += value * COS_TABLE[offset + n];
        im -= value * SIN_TABLE[offset + n];
      }
      power[k] = re * re + im * im;
    }
    const row = t * TAJWEED_N_MELS;
    let maxLog = -Infinity;
    for (let m = 0; m < TAJWEED_N_MELS; m += 1) {
      const filterOffset = m * BINS;
      let sum = 0;
      for (let k = 0; k < BINS; k += 1) {
        sum += TAJWEED_MEL_FILTERS[filterOffset + k] * power[k];
      }
      const logValue = Math.log10(Math.max(sum, 1e-10));
      data[row + m] = logValue;
      if (logValue > maxLog) maxLog = logValue;
    }
    for (let m = 0; m < TAJWEED_N_MELS; m += 1) {
      const value = Math.max(data[row + m], maxLog - 8);
      data[row + m] = (value + 4) / 4;
    }
  }

  return { data, frames };
}
