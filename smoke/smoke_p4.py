import socket, struct, time, sys, json, os, urllib.request

HOST = "127.0.0.1"
ADMIN_KEY = os.environ.get("WAR_ADMIN_KEY")  # send as x-admin-key when set
WAR = "http://127.0.0.1:5000"
XWS = "http://127.0.0.1:36000"
TITLE = "534507D4"

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f"  -- {detail}" if detail else ""))


def http(base, method, path, body=None):
    headers = {"Content-Type": "application/json"}
    if ADMIN_KEY:
        headers["x-admin-key"] = ADMIN_KEY
    req = urllib.request.Request(
        f"{base}{path}", method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=6) as r:
            raw = r.read()
            return r.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        return e.code, {}


def udp(port, payload, timeout=2.0):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(timeout)
    try:
        s.sendto(payload, (HOST, port))
        data, _ = s.recvfrom(4096)
        return data
    finally:
        s.close()


def envelope(gamertag, faction, xuid12, seq10="SMOKE00001"):
    seq = ("0009" + xuid12 + seq10).encode("ascii")
    return struct.pack("<I", 0x00006004) + seq + b"\x00" + gamertag.encode() + b"," + faction.encode()


def read_world():
    r = udp(1215, envelope("P4Bot", "A", "AAAAB0000001"))
    body = r[0x20:]
    return [dict(
        country=chr(body[0x1c + i * 0x3c]),
        numAreas=body[0x1c + i * 0x3c + 12],
        president=body[0x1c + i * 0x3c + 56],
        dead=body[0x1c + i * 0x3c + 58],
    ) for i in range(3)]


def read_nero():
    r = udp(1207, envelope("P4Bot", "A", "AAAAB0000001"))
    return r


def read_shop(faction):
    r = udp(1208, envelope("ShopBot", faction, "AAAAB0000001"))
    body = r[0x20:]
    def section(off):
        count = body[off + 0x32]
        recs = []
        for i in range(min(count, 5)):
            base = off + 0x34 + i * 12
            recs.append(dict(
                partId=struct.unpack_from("<I", body, base)[0],
                price=struct.unpack_from("<H", body, base + 6)[0],
                flag=chr(body[base + 8])))
        return count, recs
    return section(0), section(0x3f4)


# ---------------------------------------------------------------- setup
http(WAR, "POST", "/war/reset")
http(WAR, "POST", "/war/sortie", {"gamertag": "WarBotA", "areaId": 4})
w = read_world()
check("baseline season 1, all alive, presidents 4/18/26",
      all(f["dead"] == 0 for f in w)
      and [f["president"] for f in w] == [4, 18, 26],
      str([(f["country"], f["president"]) for f in w]))

# ---------------------------------------------------------------- P4a: bridge contributions
# Run one bridge battle (same flow as smoke_bridge.py, unique session id).
XA = "0009AAAAAAA00001"
XB = "0009BBBBBBB00001"
SID = "0BAD%012X" % (int(time.time()) & 0xFFFFFFFFFF)  # 16 hex chars

udp(1215, envelope("WarBotA", "A", "AAAAAAA00001"))
udp(1215, envelope("WarBotB", "B", "BBBBBBB00001"))
mk = lambda xuid, tag: {"xuid": xuid, "gamertag": tag, "machineId": "B13EBABEBABEBABE",
                       "hostAddress": "127.0.0.1", "macAddress": "AABBCCDDEEFF"}
http(XWS, "POST", "/players", mk(XA, "WarBotA"))
http(XWS, "POST", "/players", mk(XB, "WarBotB"))
sess = {"sessionId": SID, "xuid": XA, "title": "Chromehounds", "mediaId": "048EED64",
        "version": "1", "flags": 1, "publicSlotsCount": 8, "privateSlotsCount": 0,
        "hostAddress": "127.0.0.1", "macAddress": "AABBCCDDEEFF", "port": 36000}
code, _ = http(XWS, "POST", f"/title/{TITLE}/sessions", sess)
check("bridge battle session created", code == 201, f"HTTP {code}")
http(XWS, "POST", f"/title/{TITLE}/sessions/{SID}/join", {"xuids": [XB], "privateSlots": [False]})
arb = lambda xuid, score, team: {"xuid": xuid, "leaderboards": {"4294901760": {"stats": {
    "1000800a": {"type": 0, "value": score}, "1000800b": {"type": 0, "value": team}}}}}
http(XWS, "POST", f"/title/{TITLE}/sessions/{SID}/leaderboards", arb(XA, 1, 0))
http(XWS, "POST", f"/title/{TITLE}/sessions/{SID}/leaderboards", arb(XB, 0, 1))

applied = None
deadline = time.time() + 45
while time.time() < deadline:
    code, war = http(WAR, "GET", "/war")
    applied = war.get("processedBattles", {}).get(SID)
    if applied:
        break
    time.sleep(2)
check("bridge battle applied", applied is not None)
code, war = http(WAR, "GET", "/war")
ca = war.get("contributions", {}).get("WarBotA")
cb = war.get("contributions", {}).get("WarBotB")
check("contributions: WarBotA battles=1 wins=1", ca == {"battles": 1, "wins": 1}, str(ca))
check("contributions: WarBotB battles=1 wins=0", cb == {"battles": 1, "wins": 0}, str(cb))

# ---------------------------------------------------------------- P4b: economy-driven shop
# faction A price_index = 1.25 (seed) -> prices scale; B is alive so no capture lot
(s0, r0), (s1, r1) = read_shop("A")
check("shop: section0 alive-faction parts are 'N'",
      s0 > 0 and all(x["flag"] == "N" for x in r0),
      f"count={s0} first={r0[0] if r0 else None}")
base_price = r0[0]["price"] if r0 else 0
check("shop: prices scaled by A price_index 1.25 (3500 -> 4375)",
      base_price == 4375, f"price={base_price}")
check("shop: no capture lot while all factions alive",
      s1 > 0 and all(x["flag"] == "N" for x in r1),
      f"sec1 count={s1} flags={[x['flag'] for x in r1]}")

# kill faction B (capital area 2) -> B's parts enter the capture lot
http(WAR, "POST", "/war/battle", {"areaId": 2, "winner": "A", "delta": 12000})
w = read_world()
check("faction B dead after capital loss", w[1]["dead"] == 1, f"dead={w[1]['dead']}")
(s0, r0), (s1, r1) = read_shop("A")
check("shop: dead-faction parts in capture lot (section1 flag 'D')",
      s1 > 0 and all(x["flag"] == "D" for x in r1),
      f"sec1 count={s1} flags={[x['flag'] for x in r1]}")
check("shop: own section0 stays 'N' when a rival is dead",
      s0 > 0 and all(x["flag"] == "N" for x in r0))

# ---------------------------------------------------------------- P4c: maintenance window + serverDown
code, res = http(WAR, "POST", "/war/maintenance", {"hoursFromNow": 1, "durationHours": 2})
check("maintenance window set", code in (200, 201), f"HTTP {code} {res}")
r = read_nero()
st = r[40:47]
year = st[0] | (st[1] << 8)
maint_start = r[48:55]
maint_end = r[56:63]
check("NeroStatus: serverTime flag 0x04 intact", r[47] == 0x04)
ms_year = maint_start[0] | (maint_start[1] << 8)
me_year = maint_end[0] | (maint_end[1] << 8)
now = time.localtime()
soon = (ms_year == now.tm_year and 0 <= (maint_start[4] * 3600 + maint_start[5] * 60)
        - (now.tm_hour * 3600 + now.tm_min * 60) <= 4 * 3600)
check("NeroStatus: maintBegins ~1h out (lobby countdown driver)",
      ms_year == now.tm_year and soon,
      f"maint_start={ms_year}-{maint_start[2]:02d}-{maint_start[3]:02d} {maint_start[4]:02d}:{maint_start[5]:02d}")
check("NeroStatus: maintEnds ~3h out", me_year == now.tm_year, f"{me_year}")
check("NeroStatus: maintEnds flag 0x00", r[62] == 0x00)

code, res = http(WAR, "POST", "/war/down", {"down": 1})
r = read_nero()
check("NeroStatus: serverDown=1 served on the wire", r[63] == 1, f"byte63={r[63]}")
http(WAR, "POST", "/war/down", {"down": 0})
r = read_nero()
check("NeroStatus: serverDown back to 0", r[63] == 0)

# ---------------------------------------------------------------- P4d: season rollover
code, war = http(WAR, "GET", "/war")
season_before = war.get("season", {}).get("season")
winsA = war.get("contributions", {}).get("WarBotA", {}).get("wins", 0)
code, res = http(WAR, "POST", "/war/season/roll", {})
rec = res.get("record", {})
check("season rolled: history record written",
      rec.get("season") == season_before,
      str(rec))
w = read_world()
check("season 2 served; map reset; all alive",
      all(f["dead"] == 0 for f in w) and [f["numAreas"] for f in w] == [8, 8, 6],
      str([(f["country"], f["numAreas"], f["dead"]) for f in w]))
# president election: A wins=1, season 2 -> idx (1 + 1) % 13 -> id 1+2=3
check("president A rotated by war performance (season 2, 1 win -> id 3)",
      w[0]["president"] == 3, f"president={w[0]['president']}")
code, war = http(WAR, "GET", "/war")
check("squads/players survive the rollover (social persistence)",
      "WarBotA" in war.get("players", {}))
check("processedBattles cleared on rollover",
      len(war.get("processedBattles", {})) == 0)

# ---------------------------------------------------------------- P4e: auto-rollover on two-dead
http(WAR, "POST", "/war/battle", {"areaId": 2, "winner": "A", "delta": 12000})  # B dead
code, war = http(WAR, "GET", "/war")
season_mid = war.get("season", {}).get("season")
check("auto-roll not yet: only B dead", season_mid == 2, f"season={season_mid}")
res = http(WAR, "POST", "/war/battle", {"areaId": 3, "winner": "A", "delta": 12000})  # C dead -> 1 alive
code, war = http(WAR, "GET", "/war")
season_after = war.get("season", {}).get("season")
w = read_world()
check("auto-roll triggered when one faction remains (season advanced)",
      season_after == 3 and all(f["dead"] == 0 for f in w),
      f"season={season_after} deads={[f['dead'] for f in w]}")
check("warHistory has both seasons",
      len([h for h in war.get("warHistory", []) if h.get("season") in (1, 2)]) == 2,
      str([h.get("season") for h in war.get("warHistory", [])]))

print()
print(f"=== P4 SMOKE RESULT: {len(PASS)} passed, {len(FAIL)} failed ===")
for n in FAIL:
    print(f"  FAILED: {n}")
sys.exit(1 if FAIL else 0)
