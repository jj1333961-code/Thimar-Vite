import json, glob, re, unicodedata

# Juz boundaries (start surah, start ayah) -> juz number
JUZ_STARTS = [
 (1,1,1),(2,142,2),(2,253,3),(3,93,4),(4,24,5),(4,148,6),
 (5,82,7),(6,111,8),(7,88,9),(8,41,10),(9,93,11),(11,6,12),
 (12,53,13),(15,1,14),(17,1,15),(18,75,16),(21,1,17),(23,1,18),
 (25,21,19),(27,56,20),(29,46,21),(33,31,22),(36,28,23),(39,32,24),
 (41,47,25),(46,1,26),(51,31,27),(58,1,28),(67,1,29),(78,1,30),
]
# sort by surah then ayah
JUZ_STARTS.sort(key=lambda x:(x[0],x[1]))

def juz_for(surah, ayah):
    # find the last juz start <= (surah, ayah)
    res = 1
    for s,a,j in JUZ_STARTS:
        if (s, a) <= (surah, ayah):
            res = j
        else:
            break
    return res

def normalize(text):
    # remove diacritics
    text = re.sub(r'[\u064B-\u065F\u0670\u06D6-\u06ED]', '', text)
    # remove tatweel
    text = text.replace('\u0640', '')
    # normalize alef variants
    for c in '\u0622\u0623\u0625\u0671':
        text = text.replace(c, '\u0627')
    # normalize alef maqsura to ya
    text = text.replace('\u0649', '\u064A')
    # normalize ta marbuta to ha
    text = text.replace('\u0629', '\u0647')
    # collapse whitespace
    text = re.sub(r'\s+', ' ', text).strip()
    return text

source_id = 'a5543446-e907-4fe0-9067-1476ee6f7055'
rows = []
for f in sorted(glob.glob('.tmp/quran/*.json'), key=lambda x:int(x.split('/')[-1].split('.')[0])):
    d = json.load(open(f))
    surah = d['id']
    name = d['name']
    rtype = d['type']
    for v in d['verses']:
        ayah = v['aya']
        text = v['text']
        verse_key = f"{surah}:{ayah}"
        norm = normalize(text)
        juz = juz_for(surah, ayah)
        rows.append((source_id, surah, ayah, juz, text, norm, verse_key, name, rtype))

print('total rows:', len(rows))
# write normalized data to json for reuse
import json as J
out = []
for r in rows:
    out.append({
        'source_id': r[0], 'surah': r[1], 'ayah': r[2], 'juz': r[3],
        'text': r[4], 'norm': r[5], 'key': r[6]
    })
J.dump(out, open('.tmp/verses_normalized.json','w'), ensure_ascii=False)
print('saved')
