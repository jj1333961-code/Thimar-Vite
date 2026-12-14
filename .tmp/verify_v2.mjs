import { readFileSync } from 'node:fs';
globalThis.fetch = async (input) => {
  const path = 'public/' + String(input).replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '');
  try { return new Response(readFileSync(path)); } catch { return new Response('', { status: 404 }); }
};
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { buildArenaQuestions, ARENA_QUESTION_TYPES, validateArenaQuestion, ARENA_AI_LEVELS, arenaAiProfile } = await import('./arena-bundle.mjs');
const t0 = Date.now();
const priv = await buildArenaQuestions({ categories: ['quran'], difficulty: 'intermediate', count: 20, types: ARENA_QUESTION_TYPES, allowNumbers: true }, 20);
console.log('build ms', Date.now() - t0, 'n', priv.length, 'types', [...new Set(priv.map(q => q.type))].join(','));
const badCat = priv.filter(q => q.category !== 'quran');
const forbidden = priv.filter(q => /الصفحات|الأحزاب|سجدات|قلب القرآن|عروس|المنجية|الواقية/.test(q.prompt));
console.log('non-quran', badCat.length, 'general', forbidden.length);
console.log('all valid', priv.every(q => validateArenaQuestion(q).ok), priv.filter(q=>!validateArenaQuestion(q).ok).map(q=>[q.type,validateArenaQuestion(q).reason]));
console.log('numbers sample', priv.filter(q => q.type === 'numbers').slice(0, 3).map(q => [q.prompt.slice(0, 60), q.options, q.answer]));
console.log('mcq sample', priv.filter(q => q.type === 'mcq').slice(0, 2).map(q => [q.prompt.slice(0, 60), q.options, q.answer]));
const pub = await buildArenaQuestions({ categories: ['quran'], difficulty: 'easy', count: 15, types: ARENA_QUESTION_TYPES.filter(t => t !== 'numbers'), allowNumbers: false }, 15);
console.log('public types', [...new Set(pub.map(q => q.type))].join(','), 'numeric?', pub.some(q => q.numeric));
const write = await buildArenaQuestions({ categories: ['quran'], difficulty: 'easy', count: 5, makeAnswer: true }, 5);
console.log('makeAnswer types', [...new Set(write.map(q => q.type))].join(','));
console.log('ai levels', ARENA_AI_LEVELS.map(l => `${l.label}:${l.accuracy}`).join(' | '), 'profile', JSON.stringify(arenaAiProfile('expert', 20)));
