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
const rpc = async (op, data, token) => {
  const res = await fetch(`${url}/rest/v1/rpc/thimar_arena_api`, {
    method: 'POST',
    headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token, p_op: op, p_data: data }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${op} ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
};
const guest = async (name) => {
  const res = await fetch(`${url}/rest/v1/rpc/thimar_arena_guest`, {
    method: 'POST',
    headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: null, p_op: 'start', p_data: { name, avatar: 'star', device: Math.random().toString(16).slice(2) } }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`guest ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
};
const questions = Array.from({ length: 5 }, (_, i) => ({
  id: `q${i}`, category: 'quran', difficulty: 3, type: 'mcq',
  prompt: `سؤال تجريبي رقم ${i}`, options: ['أ', 'ب', 'ج', 'د'], answer: 'أ',
  explanation: 'تجربة', reference: 'تجربة', special: false,
}));
const g = await guest('مضيف تجربة');
const token = g.token;
const created = await rpc('create', { mode: 'private', name: 'مضيف تجربة', config: { capacity: 6, difficulty: 'expert' }, questions }, token);
const code = created.room.code;
console.log('room', code, 'mode', created.room.mode, 'players', created.players.length);
const after = await rpc('addai', { code }, token);
console.log('after addai players', after.players.length, after.players.map(p => p.name).join(' | '));
const state = await rpc('state', { code }, token);
console.log('state players', state.players.length);
