import re
s=open('src/data/maps.ts',encoding='utf-8').read()
lines=s.split('\n')
area_ids=[]
factions={}
for i,l in enumerate(lines):
    m=re.search(r'"areaId":\s*(\d+)',l)
    if m:
        aid=int(m.group(1))
        area_ids.append(aid)
        for j in range(i+1,i+5):
            fm=re.search(r'"faction":\s*"([A-Z])"',lines[j])
            if fm:
                factions[aid]=fm.group(1)
                break
print('num area entries:', len(area_ids))
print('unique areas:', len(set(area_ids)))
from collections import Counter
print('faction counts:', dict(Counter(factions.values())))