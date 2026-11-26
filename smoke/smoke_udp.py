import socket, struct, time, sys, urllib.request

HOST = "127.0.0.1"
PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f"  -- {detail}" if detail else ""))


def envelope(lead_id, xuid12, seq10, gamertag, faction):
    seq = ("0009" + xuid12 + seq10).encode("ascii")
    assert len(seq) == 26
    return struct.pack("<I", lead_id) + seq + b"\x00" + gamertag + faction


def udp(port, payload, timeout=2.0):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(timeout)
    try:
        s.sendto(payload, (HOST, port))
        data, _ = s.recvfrom(4096)
        return data
    finally:
        s.close()


def le32(b, o): return struct.unpack_from("<I", b, o)[0]
def le16(b, o): return struct.unpack_from("<H", b, o)[0]
def f32le(b, o): return struct.unpack_from("<f", b, o)[0]


pkt = envelope(0x00006004, "0123456789AB", "SMOKE00001", b"SmokeBot", b"A")

# ---------------- world (1215) ----------------
r = udp(1215, pkt)
check("world(1215) length == 0x23c", len(r) == 0x23c, f"got {len(r):#x}")
check("world(1215) header echo", r[:0x20] == pkt[:0x20])
body = r[0x20:]
check("world body status '01' @+1", body[1:3] == b"01", repr(body[1:3]))
now = int(time.time())
t = le32(body, 0x18)
check("world body time @+0x18 ~ now", abs(t - now) < 120, f"got {t} vs now={now}")

PRESETS = {
    "A": dict(rev=1000000, price=1.25, exch=1000, pop=5000000, troop=50000,
              areas=8, dev=10, research=150000, fac=200000, mil=100000, prez=4),
    "B": dict(rev=1200000, price=1.30, exch=1100, pop=5500000, troop=55000,
              areas=8, dev=4, research=165000, fac=220000, mil=110000, prez=18),
    "C": dict(rev=800000, price=1.20, exch=900, pop=4500000, troop=45000,
              areas=6, dev=8, research=135000, fac=180000, mil=90000, prez=26),
}
for i, fac in enumerate("ABC"):
    base = 0x1c + i * 0x3c
    country = chr(body[base])
    rev, areas = le32(body, base + 4), body[base + 12]
    price, exch = f32le(body, base + 16), le32(body, base + 20)
    pop, troop, players = le32(body, base + 24), le32(body, base + 28), le32(body, base + 32)
    dev, research = le16(body, base + 36), le32(body, base + 40)
    facb, mil = le32(body, base + 44), le32(body, base + 48)
    prez, dead = body[base + 56], body[base + 58]
    p = PRESETS[fac]
    ok = (country == fac and rev == p["rev"] and areas == p["areas"]
          and abs(price - p["price"]) < 1e-6 and exch == p["exch"]
          and pop == p["pop"] and troop == p["troop"] and dev == p["dev"]
          and research == p["research"] and facb == p["fac"] and mil == p["mil"]
          and prez == p["prez"] and dead == 0)
    detail = (f"{country}: rev={rev} areas={areas} price={price:.2f} exch={exch} pop={pop} "
              f"troop={troop} players={players} dev={dev} research={research} "
              f"fac={facb} mil={mil} prez={prez} dead={dead}")
    check(f"FactionData[{fac}] matches TS preset field-by-field", ok, detail)

for port in (1255, 1395):
    r2 = udp(port, pkt)
    check(f"world({port}) same handler, length 0x23c", len(r2) == 0x23c, f"got {len(r2):#x}")

# ---------------- game / NeroStatus (1207) ----------------
r = udp(1207, pkt)
check("game(1207) length == 64", len(r) == 64, f"got {len(r)}")
check("NeroStatus header 'CH'+23x'0'+'1'", r[:26] == b"CH" + b"0" * 23 + b"1", repr(r[:26]))
check("NeroStatus season @32 == 01 00 00 00", r[32:36] == bytes([1, 0, 0, 0]), r[32:36].hex())
check("NeroStatus version @36 == 00 00 10 00", r[36:40] == bytes([0, 0, 0x10, 0]), r[36:40].hex())
st = r[40:47]
year = st[0] | (st[1] << 8)
lt = time.localtime()
check("NeroStatus serverTime @40 ~ now",
      year == lt.tm_year and st[2] == lt.tm_mon and st[3] == lt.tm_mday,
      f"{year}-{st[2]:02d}-{st[3]:02d} {st[4]:02d}:{st[5]:02d}:{st[6]:02d}")
check("NeroStatus flags @47/@55/@62 == 04/12/00",
      r[47] == 0x04 and r[55] == 0x12 and r[62] == 0x00,
      f"{r[47]:#x} {r[55]:#x} {r[62]:#x}")
check("NeroStatus serverDown @63 == 0", r[63] == 0)

# ---------------- area (1216) ----------------
r = udp(1216, pkt)
check("area(1216) length == 0x2fc", len(r) == 0x2fc, f"got {len(r):#x}")
body = r[0x20:]
check("area body status '01' @+1", body[1:3] == b"01")
check("area time @+0x18 ~ now", abs(le32(body, 0x18) - now) < 120)
count = body[0x1c]
check("area count @+0x1c == 22", count == 22, f"got {count}")
areas = []
for i in range(count):
    base = 0x20 + i * 0x1c
    areas.append((body[base], chr(body[base + 1]), body[base + 2], le32(body, base + 4)))
check("area ids 1..22 in order", [a[0] for a in areas] == list(range(1, 23)))
check("area factions all A/B/C", all(a[1] in "ABC" for a in areas))
check("area[0] == (1,'A',flag=1) capital", areas[0][0] == 1 and areas[0][1] == "A" and areas[0][2] == 1,
      f"{areas[0]}")
check("area points == 10000 everywhere", all(a[3] == 10000 for a in areas))
print("  map:", " ".join(f"{a[0]}{a[1]}" for a in areas))

# ---------------- squad (1204) ----------------
r = udp(1204, pkt)
check("squad(1204) length == 0x500", len(r) == 0x500, f"got {len(r):#x}")
check("squad header echo", r[:0x20] == pkt[:0x20])
check("squad status byte @0x20 == 1 (EMPTY TEAM)", r[0x20] == 1, f"got {r[0x20]}")

# ---------------- shop (1208) ----------------
r = udp(1208, pkt)
check("shop(1208) length == 0x808 (0x20+2*0x3f4)", len(r) == 0x808, f"got {len(r):#x}")
body = r[0x20:]
check("shop section0 name 'Buy' @+1", body[1:4] == b"Buy", repr(body[1:4]))
cnt0 = body[0x32]
check("shop section0 count @+0x32 == 80", cnt0 == 80, f"got {cnt0}")
part = le32(body, 0x34)
stock = le16(body, 0x38)
price = le16(body, 0x3a)
flag = chr(body[0x3c])
check("shop record0 = [partId u32 LE][stock 60000][price u16][flag 'N']",
      stock == 60000 and flag == "N", f"partId={part:#010x} stock={stock} price={price} flag={flag!r}")
check("shop section1 name 'Buy' @+0x3f5", body[0x3f4 + 1:0x3f4 + 4] == b"Buy")
family = part >> 24
check("shop partId family byte in 1..7 (family<<24 encoding)", 1 <= family <= 7, f"family={family}")

# ---------------- HTTP :5000 ----------------
try:
    with urllib.request.urlopen("http://127.0.0.1:5000/", timeout=3) as resp:
        text = resp.read().decode()
    check("HTTP :5000 GET / responds", True, repr(text[:60]))
except Exception as e:
    check("HTTP :5000 GET / responds", False, str(e))

print()
print(f"=== SMOKE RESULT: {len(PASS)} passed, {len(FAIL)} failed ===")
for n in FAIL:
    print(f"  FAILED: {n}")
sys.exit(1 if FAIL else 0)
