import socket, struct, time, sys, json, os, urllib.request

HOST = "127.0.0.1"
ADMIN_KEY = os.environ.get("WAR_ADMIN_KEY")  # send as x-admin-key when set
PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f"  -- {detail}" if detail else ""))


def envelope(gamertag, faction, xuid12="0123456789AB", seq10="SMOKE00001", lead=0x00006004):
    seq = ("0009" + xuid12 + seq10).encode("ascii")
    assert len(seq) == 26
    # CSV portion: gamertag terminated by ',' then the faction char (so the
    # server's decoder reads gamertag without the faction glued on).
    return struct.pack("<I", lead) + seq + b"\x00" + gamertag.encode() + b"," + faction.encode()


def udp(port, payload, timeout=2.0):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(timeout)
    try:
        s.sendto(payload, (HOST, port))
        data, _ = s.recvfrom(4096)
        return data
    finally:
        s.close()


def http(method, path, body=None):
    headers = {"Content-Type": "application/json"}
    if ADMIN_KEY:
        headers["x-admin-key"] = ADMIN_KEY
    req = urllib.request.Request(
        f"http://{HOST}:5000{path}", method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers=headers)
    with urllib.request.urlopen(req, timeout=6) as r:
        return json.loads(r.read() or b"{}")


def squad_body(team=b"SmokeSqd", members=((0x00090123456789AB, b"SmokeBot", 1),)):
    b = bytearray(0x4e0)
    b[0:len(team)] = team
    for i in range(11):
        struct.pack_into("<I", b, 0x14 + i * 4, i + 1)
    b[0x40:0x42] = b"EN"
    struct.pack_into("<II", b, 0x54, 0x1111, 0x2222)
    for k in range(4):
        struct.pack_into("<H", b, 0x5c + k * 2, k + 1)
    b[0x64:0x67] = b"RGB"
    for i, (xuid, name, flag) in enumerate(members[:20]):
        base = 0x120 + i * 0x30
        struct.pack_into("<Q", b, base, xuid)
        b[base + 8:base + 8 + len(name)] = name
        b[base + 0x2c] = flag
    return bytes(b)


def read_world():
    r = udp(1215, envelope("SmokeBot", "A"))
    body = r[0x20:]
    out = []
    for i in range(3):
        base = 0x1c + i * 0x3c
        out.append(dict(
            country=chr(body[base]),
            numAreas=body[base + 12],
            revenue=struct.unpack_from("<I", body, base + 4)[0],
            research_level=struct.unpack_from("<H", body, base + 36)[0],
            research_budget=struct.unpack_from("<I", body, base + 40)[0],
            dead=body[base + 58]))
    return out


def read_area(area_id):
    r = udp(1216, envelope("SmokeBot", "A"))
    body = r[0x20:]
    base = 0x20 + (area_id - 1) * 0x1c
    return dict(id=body[base], owner=chr(body[base + 1]),
                points=struct.unpack_from("<I", body, base + 4)[0])


# ---------------------------------------------------------------- setup
http("POST", "/war/reset")
w = read_world()
check("reset: baseline numAreas 8/8/6", [f["numAreas"] for f in w] == [8, 8, 6],
      str([f["numAreas"] for f in w]))
check("reset: all factions alive", all(f["dead"] == 0 for f in w))
a4 = read_area(4)
check("reset: area 4 owner B", a4["owner"] == "B", str(a4))

# ---------------------------------------------------------------- P2: squad persistence
push = envelope("SmokeBot", "A") + squad_body()
r = udp(1204, push)
check("squad PUSH reply length 0x500", len(r) == 0x500, f"got {len(r):#x}")
check("squad PUSH reply status byte 0 (real team)", r[0x20] == 0, f"got {r[0x20]}")
check("squad PUSH reply teamName 'SmokeSqd'", r[0x21:0x29] == b"SmokeSqd", repr(r[0x21:0x29]))
member_xuid = struct.unpack_from("<Q", r, 0x20 + 0x120)[0]
check("squad PUSH reply member0 XUID round-trips",
      member_xuid == 0x00090123456789AB, f"{member_xuid:#018x}")
check("squad PUSH reply member0 name", r[0x148:0x148 + 8] == b"SmokeBot", repr(r[0x148:0x156]))
emblem0 = struct.unpack_from("<H", r, 0x20 + 0x5c)[0]
check("squad PUSH reply emblem slot0 short", emblem0 == 1, f"got {emblem0}")

r = udp(1204, envelope("SmokeBot", "A"))
check("squad READ (SmokeBot) -> stored team", r[0x20] == 0 and r[0x21:0x29] == b"SmokeSqd",
      f"status={r[0x20]} team={r[0x21:0x29]!r}")
r = udp(1204, envelope("OtherBot", "B"))
check("squad READ (OtherBot) -> empty team", r[0x20] == 1, f"status={r[0x20]}")

war = http("GET", "/war")
check("war state: squad persisted", "SMOKESQD" in war.get("squads", {}), str(list(war.get("squads", {}).keys())))
p = war.get("players", {}).get("SmokeBot")
check("war state: player registered in squad", p is not None and p.get("squad") == "SMOKESQD", str(p))

# ---------------------------------------------------------------- P3: battle -> ownership
res = http("POST", "/war/battle", {"areaId": 4, "winner": "A", "delta": 12000})
rec = res.get("record", {})
check("battle area4: flipped", rec.get("flipped") is True, str(rec))
a4 = read_area(4)
check("area 4 now owned by A", a4["owner"] == "A", str(a4))
w = read_world()
check("world: A numAreas 9, B 7 after flip",
      w[0]["numAreas"] == 9 and w[1]["numAreas"] == 7,
      str([f["numAreas"] for f in w]))
check("world: nobody dead yet", all(f["dead"] == 0 for f in w))

# ---------------------------------------------------------------- P3: economy tick
w0 = read_world()
http("POST", "/war/tick", {"times": 1})
w1 = read_world()
# A: income = fixedIncome 100 + 9 areas * 1000 = 9100
check("tick: A revenue +9100", w1[0]["revenue"] == w0[0]["revenue"] + 9100,
      f"{w0[0]['revenue']} -> {w1[0]['revenue']}")
# B: income = 100 + 7 * 1000 = 7100
check("tick: B revenue +7100", w1[1]["revenue"] == w0[1]["revenue"] + 7100,
      f"{w0[1]['revenue']} -> {w1[1]['revenue']}")
# seeded A research_budget 150000 >= 100000 -> level-up on first tick
check("tick: A research level 10 -> 11", w1[0]["research_level"] == 11 and w0[0]["research_level"] == 10,
      f"{w0[0]['research_level']} -> {w1[0]['research_level']}")

# ---------------------------------------------------------------- P3: capital loss -> dead
http("POST", "/war/battle", {"areaId": 2, "winner": "A", "delta": 12000})
w = read_world()
check("capital loss: B dead=1", w[1]["dead"] == 1, f"dead={w[1]['dead']}")
a2 = read_area(2)
check("area 2 (B capital) now owned by A", a2["owner"] == "A", str(a2))

# dead faction does not tick
w0 = read_world()
http("POST", "/war/tick", {"times": 1})
w1 = read_world()
check("tick: dead B revenue unchanged", w1[1]["revenue"] == w0[1]["revenue"],
      f"{w0[1]['revenue']} -> {w1[1]['revenue']}")
expected_a = 100 + w0[0]["numAreas"] * 1000
check("tick: living A still grows", w1[0]["revenue"] == w0[0]["revenue"] + expected_a,
      f"areas={w0[0]['numAreas']} expected +{expected_a}")

# ---------------------------------------------------------------- reset restores baseline
http("POST", "/war/reset")
w = read_world()
check("reset: numAreas back to 8/8/6", [f["numAreas"] for f in w] == [8, 8, 6])
check("reset: B alive again", w[1]["dead"] == 0)
a4 = read_area(4)
check("reset: area 4 back to B", a4["owner"] == "B", str(a4))
r = udp(1204, envelope("SmokeBot", "A"))
check("reset: squads cleared (empty team again)", r[0x20] == 1, f"status={r[0x20]}")

print()
print(f"=== WAR SMOKE RESULT: {len(PASS)} passed, {len(FAIL)} failed ===")
for n in FAIL:
    print(f"  FAILED: {n}")
sys.exit(1 if FAIL else 0)
