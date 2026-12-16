import { readFileSync } from 'node:fs';
globalThis.fetch = async (input) => {
  const path = 'public/' + String(input).replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '');
  try { return new Response(readFileSync(path)); } catch { return new Response('', { status: 404 }); }
};
const { buildArenaQuestions } = await import('./arena-bundle.mjs');
for (const difficulty of ['beginner','easy','intermediate','advanced','expert']) {
  const t0 = Date.now();
  const qs = await buildArenaQuestions({ difficulty, count: 10, timer: 20 }, 10);
  console.log(difficulty, 'count', qs.length, 'ms', Date.now() - t0, 'types', [...new Set(qs.map(q=>q.type))].join(','), 'seconds', qs.map(q=>q.seconds).join(' '));
}
console.log('sample', JSON.stringify(await buildArenaQuestions({ difficulty: 'expert', count: 3, allowNumbers: true }, 3)).slice(0, 400));
