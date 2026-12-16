import { readdirSync, readFileSync } from 'node:fs';
const assets = readdirSync('dist/assets');
let anon = '';
for (const f of assets) {
  const t = readFileSync(`dist/assets/${f}`, 'utf8');
  const m = t.match(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
  if (m) { anon = m[0]; break; }
}
if (!anon) { console.log('NO_ANON'); process.exit(1); }
const url = 'https://jbsvmpiwdwowizzfzlqr.supabase.co';
const headers = { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' };
const post = async (path, body) => {
  const res = await fetch(`${url}/rest/v1/rpc/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
};
const rpc = (op, data, token) => post('thimar_arena_api', { p_token: token, p_op: op, p_data: data });
const guest = (name) => post('thimar_arena_guest', { p_token: null, p_op: 'start', p_data: { name, avatar: 'star', device: Math.random().toString(16).slice(2) } });

const host = await guest('مضيف الاختبار');
const rival = await guest('منافس الاختبار');
const questions = Array.from({ length: 3 }, (_, i) => ({
  id: `q${i}`, category: 'quran', difficulty: 5, type: 'write',
  prompt: `اكتب اسم السورة: «سؤال تجريبي ${i}»`,
  options: [], answer: 'البقرة', explanation: 'تجربة', reference: 'تجربة', special: false,
  seconds: 5,
}));
const created = await rpc('create', { mode: 'private', name: 'مضيف الاختبار', config: { capacity: 6, difficulty: 'expert', makeAnswer: true, timer: 20 }, questions }, host.token);
const code = created.room.code;
console.log('room', code, 'players', created.players.length, 'timer0', created.room.timer);

await rpc('join', { code, name: 'منافس الاختبار', avatar: 'moon' }, rival.token);
const chat1 = await rpc('chat', { code, text: 'السلام عليكم، موفقين' }, host.token);
console.log('chat after host', chat1.room.chat.length, chat1.room.chat[0]?.text);
const chat2 = await rpc('chat', { code, text: 'وعليكم السلام' }, rival.token);
console.log('chat after rival', chat2.room.chat.length);
const empty = await rpc('chat', { code, text: '   ' }, rival.token).then(() => 'accepted').catch((e) => String(e).includes('EMPTY_MESSAGE') ? 'rejected' : String(e).slice(0, 80));
console.log('empty chat', empty);

const ai = await rpc('addai', { code }, host.token);
console.log('players after addai', ai.players.length);

const started = await rpc('start', { code, ai: false }, host.token);
console.log('status', started.room.status, 'server timer', started.room.timer, 'remaining', started.room.remaining, 'revealed', started.room.revealed);

await new Promise((r) => setTimeout(r, 6500));

const revealed = await rpc('state', { code }, host.token);
console.log('revealed', revealed.room.revealed, 'results', revealed.room.results.map((r) => `${r.name}:${r.choice}:${r.correct}`).join(' | '));
console.log('answer visible', revealed.room.question?.answer);
