import json, urllib.request, time
ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk"
URL = "https://jbsvmpiwdwowizzfzlqr.supabase.co/rest/v1/thimar_quran_metadata"
SRC = "a5543446-e907-4fe0-9067-1476ee6f7055"
REVELATION = {}
import json as J
# build list
rows=[]
for i in range(1,115):
    d=J.load(open(f'.tmp/quran/{i}.json'))
    rows.append({
        "source_id": SRC,
        "surah_number": d['id'],
        "surah_name_ar": d['name'],
        "surah_name_en": d['transliteration'],
        "revelation_type": d['type'],
        "ayah_count": d['total_verses'],
    })
# insert in batches via REST (upsert)
# Use PostgREST insert with Prefer: resolution=ignore-duplicates
data=json.dumps(rows).encode()
req=urllib.request.Request(URL, data=data, headers={
    "apikey":ANON,"Authorization":f"Bearer {ANON}","Content-Type":"application/json",
    "Prefer":"return=minimal,resolution=ignore-duplicates"})
try:
    with urllib.request.urlopen(req) as resp:
        print("status", resp.status, resp.read()[:200])
except Exception as e:
    print("ERR", e)
