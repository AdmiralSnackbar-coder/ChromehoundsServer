import socket, struct, time, sys, json, os, urllib.request

HOST = "127.0.0.1"
WAR = "http://127.0.0.1:5000"    # ocjs admin API
XWS = "http://127.0.0.1:36000"   # Xenia-WebServices
TITLE = "534507D4"
ADMIN_KEY = os.environ.get("WAR_ADMIN_KEY")  # send as x-admin-key when set
# Unique per run: XWS claims arbitration rows by (session, view, player) forever,
# so a re-used session id produces no new reports on re-runs.
SID = "0BAD%012X" % (int(time.time()) & 0xFFFFFFFFFF)  # 16 hex chars
XA = "0009AAAAAAA00001"          # WarBotA (faction A)
XB = "0009BBBBBBB00001"          # WarBotB (faction B)

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f"  -- {detail}" if detail else ""))


def http(base, method, path, body=None, ok=(200, 201)):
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


def read_area(area_id):
    r = udp(1216, envelope("WarBotA", "A", "AAAAAAA00001"))
    body = r[0x20:]
    base = 0x20 + (area_id - 1) * 0x1c
    return chr(body[base + 1])


def read_world():
    r = udp(1215, envelope("WarBotA", "A", "AAAAAAA00001"))
    body = r[0x20:]
    return [body[0x1c + i * 0x3c + 12] for i in range(3)]


# ---------------------------------------------------------------- setup
code, _ = http(WAR, "POST", "/war/reset")
check("war reset", code in (200, 201), f"HTTP {code}")
code, _ = http(WAR, "POST", "/war/sortie", {"gamertag": "WarBotA", "areaId": 4})
check("sortie target set (WarBotA -> area 4)", code in (200, 201), f"HTTP {code}")
check("area 4 baseline owner B", read_area(4) == "B")

# register the two players in the WAR registry (faction from the envelope)
udp(1215, envelope("WarBotA", "A", "AAAAAAA00001"))
udp(1215, envelope("WarBotB", "B", "BBBBBBB00001"))
code, war = http(WAR, "GET", "/war")
pa = war.get("players", {}).get("WarBotA")
pb = war.get("players", {}).get("WarBotB")
check("war registry: WarBotA faction A", pa is not None and pa["faction"] == "A", str(pa))
check("war registry: WarBotB faction B", pb is not None and pb["faction"] == "B", str(pb))

# ---------------------------------------------------------------- XWS side
mk = lambda xuid, tag: {
    "xuid": xuid, "gamertag": tag, "machineId": "B13EBABEBABEBABE",
    "hostAddress": "127.0.0.1", "macAddress": "AABBCCDDEEFF",
}
code, _ = http(XWS, "POST", "/players", mk(XA, "WarBotA"))
check("XWS player A registered", code == 201, f"HTTP {code}")
code, _ = http(XWS, "POST", "/players", mk(XB, "WarBotB"))
check("XWS player B registered", code == 201, f"HTTP {code}")

sess = {
    "sessionId": SID, "xuid": XA, "title": "Chromehounds", "mediaId": "048EED64",
    "version": "1", "flags": 1, "publicSlotsCount": 8, "privateSlotsCount": 0,
    "hostAddress": "127.0.0.1", "macAddress": "AABBCCDDEEFF", "port": 36000,
}
code, _ = http(XWS, "POST", f"/title/{TITLE}/sessions", sess)
check("XWS session created", code == 201, f"HTTP {code}")

code, _ = http(XWS, "POST", f"/title/{TITLE}/sessions/{SID}/join",
               {"xuids": [XB], "privateSlots": [False]})
check("XWS player B joined", code in (200, 201), f"HTTP {code}")

# TrueSkill arbitration view (0xFFFF0000), per player: RELATIVE_SCORE / SESSION_TEAM.
# NOTE: the controller's PropertyId prepends its own '0x' — stat keys go as BARE
# hex (the real client does the same); '0x1000800a' would parse to NaN.
def arb(xuid, score, team):
    return {
        "xuid": xuid,
        "leaderboards": {
            "4294901760": {
                "stats": {
                    "1000800a": {"type": 0, "value": score},
                    "1000800b": {"type": 0, "value": team},
                }
            }
        },
    }

code, _ = http(XWS, "POST", f"/title/{TITLE}/sessions/{SID}/leaderboards", arb(XA, 1, 0))
check("XWS arbitration report A (score 1, team 0)", code in (200, 201), f"HTTP {code}")
code, _ = http(XWS, "POST", f"/title/{TITLE}/sessions/{SID}/leaderboards", arb(XB, 0, 1))
check("XWS arbitration report B (score 0, team 1)", code in (200, 201), f"HTTP {code}")# ---------------------------------------------------------------- bridge applies it
record = None
deadline = time.time() + 45
while time.time() < deadline:
    code, war = http(WAR, "GET", "/war")
    record = war.get("processedBattles", {}).get(SID)
    if record:
        break
    time.sleep(2)
check("bridge applied the session battle", record is not None,
      f"waited {int(45 - (deadline - time.time()))}s")
if record:
    check("bridge battle: area 4", record.get("areaId") == 4, str(record))
    check("bridge battle: winner A", record.get("winner") == "A", str(record))
    check("bridge battle: mode score", record.get("mode") == "score", str(record))
    code, war = http(WAR, "GET", "/war")
    battles = [b for b in war.get("battles", []) if b.get("note") == f"bridge:{SID}"]
    check("battles ledger has the bridge record", len(battles) == 1, str(battles))

    check("area 4 now owned by A (UDP live)", read_area(4) == "A")
    areas = read_world()
    check("world numAreas 9/7/6 after the bridge battle", areas == [9, 7, 6], str(areas))

    # idempotency: re-posting the same reports must NOT double-apply
    http(XWS, "POST", f"/title/{TITLE}/sessions/{SID}/leaderboards", arb(XA, 1, 0))
    time.sleep(9)
    code, war = http(WAR, "GET", "/war")
    battles = [b for b in war.get("battles", []) if b.get("note") == f"bridge:{SID}"]
    check("bridge is idempotent (no double-apply)", len(battles) == 1, f"count={len(battles)}")

print()
print(f"=== BRIDGE SMOKE RESULT: {len(PASS)} passed, {len(FAIL)} failed ===")
for n in FAIL:
    print(f"  FAILED: {n}")
sys.exit(1 if FAIL else 0)
