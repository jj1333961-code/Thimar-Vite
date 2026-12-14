import { readFileSync } from 'node:fs';
globalThis.fetch = async (input) => {
  const path = 'public/' + String(input).replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '');
  try { return new Response(readFileSync(path)); } catch { return new Response('', { status: 404 }); }
};
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { buildArenaQuestions, ARENA_QUESTION_TYPES, validateArenaQuestion, ARENA_LEVELS, arenaAiProfile, ARENA_AI_LEVELS, dedupeArenaQuestions, questionFingerprint } = await import('./arena-bundle.mjs');
console.log('levels', ARENA_LEVELS.length, ARENA_LEVELS.map(l => `${l.level}:${l.title}:${l.types.length}`).join(' | '));
let failures = [];
for (const spec of ARENA_LEVELS) {
  const qs = await buildArenaQuestions({ categories: ['quran'], difficulty: spec.id, count: 20, types: ARENA_QUESTION_TYPES, allowNumbers: false, special: false }, 20);
  const ok = qs.every(q => validateArenaQuestion(q).ok);
  const types = [...new Set(qs.map(q => q.type))].join(',');
  const illegal = qs.filter(q => !spec.types.includes(q.type));
  if (!ok || illegal.length) failures.push({ level: spec.id, ok, illegal: illegal.map(q => q.type) });
  console.log(`L${spec.level} n=${qs.length} valid=${ok} types=${types} ai=${arenaAiProfile(spec.id, 20).label}`);
  if (spec.level === 10) {
    const seenTypes = new Set();
    for (let i = 0; i < 6; i++) {
      const more = await buildArenaQuestions({ categories: ['quran'], difficulty: 'l10', count: 20, types: ARENA_QUESTION_TYPES, allowNumbers: false, special: false }, 20);
      more.forEach(q => seenTypes.add(q.type));
    }
    console.log('L10 types across builds:', [...seenTypes].join(','));
    const samples = {};
    for (const q of qs) if (!samples[q.type]) samples[q.type] = q;
    for (const [t, q] of Object.entries(samples)) console.log('SAMPLE', t, '|', q.prompt.replace(/\n/g,' / ').slice(0,90), '|', q.options.slice(0,2), '|', q.answer.slice(0,30));
  }
}
console.log('failures', JSON.stringify(failures));
console.log('unique fingerprints', new Set(ARENA_LEVELS.map(l=>l.id)).size);
const ai = ARENA_AI_LEVELS.map(l => `${l.level}:${l.accuracy}`).join(',');
console.log('ai profiles', ai);
