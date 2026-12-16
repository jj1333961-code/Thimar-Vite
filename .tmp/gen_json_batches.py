import json
data = json.load(open('.tmp/verses_normalized.json'))
# build compact records
recs = [{'surah':r['surah'],'ayah':r['ayah'],'juz':r['juz'],'text':r['text'],'norm':r['norm'],'key':r['key']} for r in data]
BATCH=100
for i in range(0,len(recs),BATCH):
    chunk=recs[i:i+BATCH]
    json.dump(chunk, open(f'.tmp/json_batch_{i//BATCH}.json','w'), ensure_ascii=False, separators=(',',':'))
print('batches:', (len(recs)+BATCH-1)//BATCH)
