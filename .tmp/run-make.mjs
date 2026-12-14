import { readFileSync } from 'node:fs';
globalThis.fetch = async (input) => {
  const path = 'public/' + String(input).replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '');
  try { return new Response(readFileSync(path)); } catch { return new Response('', { status: 404 }); }
};
const { buildArenaQuestions } = await import('./arena-bundle.mjs');
for (const difficulty of ['beginner','intermediate','expert']) {
  const qs = await buildArenaQuestions({ difficulty, count: 10, makeAnswer: true }, 10);
  console.log('makeAnswer', difficulty, qs.length, [...new Set(qs.map(q=>q.type))].join(','), qs.every(q=>q.type==='write') ? 'all-write' : 'MIXED', 'maxAnswerWords', Math.max(...qs.map(q=>q.answer.split(/\s+/).length)));
}
const oq = await buildArenaQuestions({ difficulty: 'expert', count: 10, types: ['order'], allowNumbers: false }, 10);
console.log('order expert', oq.length, oq.map(q=>q.difficulty).join(','), 'opts', oq.every(q=>q.options.length===0));
