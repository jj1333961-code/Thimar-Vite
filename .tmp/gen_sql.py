import json
data = json.load(open('.tmp/verses_normalized.json'))
src = 'a5543446-e907-4fe0-9067-1476ee6f7055'
def esc(s):
    return s.replace("'", "''")
BATCH = 200
batch_num = 0
for i in range(0, len(data), BATCH):
    chunk = data[i:i+BATCH]
    vals = []
    for r in chunk:
        vals.append(f"('{src}',{r['surah']},{r['ayah']},{r['juz']},'{esc(r['text'])}','{esc(r['norm'])}','{esc(r['key'])}')")
    sql = "INSERT INTO public.thimar_quran_verses (source_id, surah_number, ayah_number, juz_number, text_canonical, text_normalized, verse_key) VALUES " + ",".join(vals) + " ON CONFLICT (source_id, surah_number, ayah_number) DO NOTHING;"
    fn = f'.tmp/verses_batch_{batch_num}.sql'
    open(fn, 'w', encoding='utf-8').write(sql)
    batch_num += 1
print('batches:', batch_num)
