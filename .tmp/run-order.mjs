import { readFileSync } from 'node:fs';
globalThis.fetch = async (input) => {
  const path = 'public/' + String(input).replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '');
  try { return new Response(readFileSync(path)); } catch { return new Response('', { status: 404 }); }
};
const { buildArenaQuestions } = await import('./arena-bundle.mjs');
for (const types of [['order'], ['write'], ['complete'], ['mcq']]) {
  for (const difficulty of ['beginner','intermediate','expert']) {
    try {
      const qs = await buildArenaQuestions({ difficulty, count: 10, types, allowNumbers: false }, 10);
      console.log(types[0], difficulty, qs.length, qs.map(q => `${q.type}/${q.difficulty}/${q.seconds}`).join(' '));
    } catch (e) { console.log(types[0], difficulty, 'ERR', e.message); }
  }
}
const one = await buildArenaQuestions({ difficulty: 'intermediate', count: 1, types: ['order'], allowNumbers: false }, 1);
console.log('ORDER SAMPLE', JSON.stringify(one[0]).slice(0, 500));
