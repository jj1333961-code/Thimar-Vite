import { readdirSync, readFileSync } from 'node:fs';
const assets = readdirSync('dist/assets');
let anon = '';
for (const f of assets) {
  const t = readFileSync(`dist/assets/${f}`, 'utf8');
  const m = t.match(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
  if (m) { anon = m[0]; break; }
}
const url = 'https://jbsvmpiwdwowizzfzlqr.supabase.co';
const headers = { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' };
const post = async (path, body) => {
  const res = await fetch(`${url}/rest/v1/rpc/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} ${res.status}: ${text.slice(0, 240)}`);
  return JSON.parse(text);
};
const rpc = (op, data, token) => post('thimar_arena_api', { p_token: token, p_op: op, p_data: data });
const guest = (name) => post('thimar_arena_guest', { p_token: null, p_op: 'start', p_data: { name, avatar: 'star', device: Math.random().toString(16).slice(2) } });
const host = await guest('مضيف الصناعة');
const rival = await guest('صانع المنافس');
const questions = [{
  id: 'q1', category: 'quran', difficulty: 3, type: 'mcq',
  prompt: 'من أي سورة هذه الآية؟ «إِنَّا أَعْطَيْنَاكَ الْكَوْثَرَ»',
  options: ['الكوثر', 'الماعون', 'قريش', 'التكاثر'], answer: 'الكوثر',
  explanation: 'الكوثر', reference: 'القرآن: الكوثر', special: false, seconds: 12,
}];
const created = await rpc('create', { mode: 'private', name: 'مضيف الصناعة', config: { capacity: 4, difficulty: 'intermediate', makeAnswer: true, timer: 20 }, questions }, host.token);
const code = created.room.code;
console.log('room', code, 'phase', created.room.phase);
await rpc('join', { code, name: 'صانع المنافس', avatar: 'moon' }, rival.token);
const started = await rpc('start', { code, ai: false }, host.token);
console.log('started', started.room.status, 'phase', started.room.phase, 'options hidden', (started.room.question?.options || []).length, 'answer hidden', started.room.question?.answer === undefined);
const c1 = await rpc('craft', { code, index: 0, choice: 'الماعون' }, host.token);
console.log('after host craft phase', c1.room.phase, 'crafts', c1.room.crafts.map(c => c.name));
const c2 = await rpc('craft', { code, index: 0, choice: 'قريش' }, rival.token);
console.log('after rival craft phase', c2.room.phase, 'options', c2.room.question?.options, 'crafts', c2.room.crafts.length);
const a1 = await rpc('answer', { code, index: 0, choice: 'قريش', elapsedMs: 3000 }, host.token);
console.log('host picked rival made answer -> revealed', a1.room.revealed);
const a2 = await rpc('answer', { code, index: 0, choice: 'الكوثر', elapsedMs: 3000 }, rival.token);
console.log('revealed', a2.room.revealed, 'answer', a2.room.question?.answer);
console.log('results', a2.room.results.map(r => `${r.name}:${r.choice}:${r.correct}:${r.points}`).join(' | '));
console.log('players score', a2.players.map(p => `${p.name}:${p.score}`).join(' | '));
console.log('crafts after', a2.room.crafts.map(c => `${c.name}:${c.text}`));
