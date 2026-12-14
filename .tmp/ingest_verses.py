import json, urllib.request, time

ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk"
URL = "https://jbsvmpiwdwowizzfzlqr.supabase.co/rest/v1/rpc/thimar_quran_ingest_verses"
SRC = "a5543446-e907-4fe0-9067-1476ee6f7055"

total_ins=0; total_skip=0
for i in range(63):
    data = json.load(open(f'.tmp/json_batch_{i}.json'))
    payload = {"p_source_id": SRC, "p_verses": data}
    req = urllib.request.Request(URL, data=json.dumps(payload).encode('utf-8'),
        headers={"apikey": ANON, "Authorization": f"Bearer {ANON}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as resp:
            r = json.loads(resp.read())
            total_ins += r.get('inserted',0)
            total_skip += r.get('skipped',0)
            print(f"batch {i}: {r}")
    except Exception as e:
        print(f"batch {i} ERROR: {e}")
    time.sleep(0.3)
print("TOTAL inserted:", total_ins, "skipped:", total_skip)
