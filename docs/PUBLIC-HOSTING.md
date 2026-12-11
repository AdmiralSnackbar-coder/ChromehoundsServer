# Public Hosting Guide

Run ChromehoundsServer beyond your LAN so friends (or a community) can join
from the internet.

> **You must own Chrome Hounds.** This guide covers server hosting only.
> For local/LAN setup see `docs/SETUP.md`.

---

## 1. How the network works (two distinct paths)

Understanding this before you touch any config saves hours of confusion.

### Path A — Server-bound (the server must be reachable)

The client talks **directly to your server** over the following ports. These
must be reachable from the internet for public hosting:

| Protocol | Port(s) | Purpose |
|----------|---------|---------|
| TCP | `36000` | XLive HTTP API — login, profile, archive, discovery bridge |
| UDP | `1204` | Squad service |
| UDP | `1207` | Game/status service |
| UDP | `1208` | Shop service |
| UDP | `1215` | World service (live war state) |
| UDP | `1216` | Area service |
| UDP | `1255` | World sub-service |
| UDP | `1257` | Shop sub-service |
| UDP | `1388` | Shop sub-service |
| UDP | `1395` | World sub-service |
| UDP | `1397` | Shop sub-service |
| TCP | `5000` | Admin API — **keep private unless you need remote admin** |

That is **12 ports** (1 TCP + 10 UDP) for gameplay, plus 1 admin TCP.

### Path B — P2P / relay (client-to-client, NOT server-bound)

In-match data (position, hit registration, etc.) flows **peer-to-peer**.
The server never relays it. If direct P2P is blocked (symmetric NAT, CGNAT),
the client falls back to **STUN → TURN relay** via Cloudflare Realtime.
The server's only role here is to hand out TURN credentials through
`GET :36000/turn` (XWS endpoint). No extra ports to open for this path.

> **Key takeaway:** you only need to expose the 12 server-bound ports.
> P2P/TURN is client-side.

---

## 2. The #1 gotcha: `services.json` hardcodes a LAN IP

The file `xws/src/titles/534507D4/services.json` contains:

```json
{ "address": "192.168.0.194", ... }
```

This is the IP the client is told to use for **all 10 UDP game-protocol
services**. On a LAN, that's your router's internal address. On the
internet, it must be your **public IP or domain name**.

**Fix before hosting publicly:**

```json
{ "address": "YOUR_PUBLIC_IP_OR_DOMAIN", ... }
```

- If using a dynamic IP (home connection), use a DDNS hostname
  (e.g. `myserver.dynv6.com`) and point it at your current public IP.
- If using a VPS with a static IP, put the IP directly.
- If you front XWS with a reverse proxy / CDN (e.g. Cloudflare), the
  **UDP ports cannot go through it** — the address here must resolve to
  the machine that actually binds the UDP sockets.

> **This is the single most common reason "I opened all the ports but the
> client can't connect."** Double-check `services.json` first.

---

## 3. Option A — Home NAT (port forwarding)

Best for: a friends server on a home connection. Cheapest option.

### 3a. Requirements

- A router that supports **port forwarding** (most do).
- A **dynamic or static public IP** (check at `whatismyip.com`).
  - Dynamic IP → use a DDNS service (No-IP, DuckDNS, DynDNS) so the
    hostname in `services.json` stays valid.
- The server machine on a **fixed LAN IP** (e.g. `192.168.0.194`) so the
  forwarding rules stay stable.
- The router must **not** use **CGNAT** (carrier-grade NAT). If your
  public IP at `whatismyip.com` differs from the WAN IP on your router's
  admin page, you are behind CGNAT and this will **not work**.

### 3b. Port-forwarding rules (router admin page)

Create **12 forwarding rules** (or 13 if you want remote admin):

| External port | Internal port | Protocol | Internal target |
|---------------|---------------|----------|-----------------|
| `36000` | `36000` | TCP | `192.168.0.194` |
| `1204` | `1204` | UDP | `192.168.0.194` |
| `1207` | `1207` | UDP | `192.168.0.194` |
| `1208` | `1208` | UDP | `192.168.0.194` |
| `1215` | `1215` | UDP | `192.168.0.194` |
| `1216` | `1216` | UDP | `192.168.0.194` |
| `1255` | `1255` | UDP | `192.168.0.194` |
| `1257` | `1257` | UDP | `192.168.0.194` |
| `1388` | `1388` | UDP | `192.168.0.194` |
| `1395` | `1395` | UDP | `192.168.0.194` |
| `1397` | `1397` | UDP | `192.168.0.194` |
| `5000` *(optional)* | `5000` | TCP | `192.168.0.194` |

> **Do NOT forward `27017` (Mongo).** It should stay on loopback.

### 3c. Windows Firewall

The bundled `firewall.bat` creates rules for `profile=private` only.
For internet traffic the connection profile is typically **public**, so
either:

- Change the network profile to **private** (Settings → Network →
  Properties → select the network → "Private network"), **or**
- Re-run the firewall rules with `profile=any`:

```powershell
# Run as Administrator
1204,1207,1208,1215,1216,1255,1257,1388,1395,1397 | ForEach-Object {
  New-NetFirewallRule -DisplayName "CH UDP $_ (any)" -Direction Inbound `
    -Protocol UDP -LocalPort $_ -Action Allow -Profile Any
}
New-NetFirewallRule -DisplayName "CH XWS (any)" -Direction Inbound `
  -Protocol TCP -LocalPort 36000 -Action Allow -Profile Any
# Admin (only if you want remote admin):
New-NetFirewallRule -DisplayName "CH Admin (any)" -Direction Inbound `
  -Protocol TCP -LocalPort 5000 -Action Allow -Profile Any
```

### 3d. Client config

Each player's `settings.toml` (in their Xenia install) must point at
**your public IP or DDNS hostname**:

```toml
[Live]
api_address = "http://YOUR_PUBLIC_IP:36000/"
api_list    = "http://YOUR_PUBLIC_IP:36000"
network_mode = 2
upnp = true
xstorage_user_data_backend = true

[HID]
keyboard_mode = 1
```

And `services.json` on the server (see §2) must use the same address.

### 3e. Limitations of home hosting

- **Dynamic IP** changes → DDNS required; brief outages on ISP reassignment.
- **Upload bandwidth** is the bottleneck: each concurrent player consumes
  a few KB/s of UDP. 10–20 players is realistic on a typical 50 Mbps upload.
- **Availability**: your PC must stay on and awake. Disable Windows sleep.
- **Security**: a public IP with 12 open ports is a small but real target.
  Set `WAR_ADMIN_KEY`, keep Mongo on loopback, and consider a VPS (§4) if
  you want a cleaner attack surface.

---

## 4. Option B — VPS / cloud

Best for: a community server, stable uptime, no CGNAT headaches.

### 4a. What to pick

| Provider | Notes |
|----------|-------|
| **Hetzner** | Best price/perf in EU. AX41 (4 vCPU, 8 GB) ≈ €5/mo. |
| **OVH** | EU, larger IPs, good for higher player counts. |
| **DigitalOcean / Linode** | US/EU/APAC, easy, slightly pricier. |
| **GCP / AWS / Azure** | Free tiers available; you manage security groups. |

Minimum spec: **2 vCPU, 4 GB RAM, 10 Mbps+ egress**. The stack is
Node.js × 2 + `mongod` — lightweight, but UDP throughput scales with
player count.

### 4b. Bring-up (Linux)

```bash
# 1) Node.js 18+ (via nvm, nodesource, or package manager)
# 2) MongoDB (official package or docker)
# 3) Clone the repo
git clone https://github.com/AdmiralSnackbar-coder/ChromehoundsServer.git
cd ChromehoundsServer

# 4) War backend
npm install && npm run build
cp .env.example .env
# edit .env — set XWS_MONGO_URI, WAR_ADMIN_KEY, etc.
node dist/main.js &   # :5000 + 10 UDP services

# 5) XWS
cd xws
npm install && npm run build
cp .env.template .env
# edit .env — set MONGO_URI, xstorage=true, TURN_* vars (see §5)
node dist/main.js &   # :36000
```

Run both under a process manager (`systemd`, `pm2`, or `supervisor`) so
they restart on crash.

### 4c. Cloud firewall / security groups

Allow **inbound**:

- TCP `36000`
- UDP `1204, 1207, 1208, 1215, 1216, 1255, 1257, 1388, 1395, 1397`
- TCP `5000` **(restrict to your admin IP if possible)**

Deny everything else inbound. Mongo (`27017`) must be **loopback-only**
(bound to `127.0.0.1` in `mongod` config or via the cloud's internal
security group).

### 4d. `services.json` + `settings.toml`

Same as §2 and §3d — put the VPS's public IP (or a CNAME/record pointing
at it) in both places. A static IP makes this trivial: no DDNS needed.

---

## 5. TURN / relay setup (Cloudflare Realtime)

Needed when: players are behind **symmetric NAT** or **CGNAT** and direct
P2P fails. Without TURN those players can join the lobby and see the war
state but **cannot play matches** (no P2P data path).

### 5a. What the server does

XWS exposes `GET /turn` (on `:36000`). It returns Cloudflare Realtime
credentials that the client uses to obtain STUN/TURN allocation. The three
env vars that control this live in **`xws/.env`** (NOT the war backend's
`.env`):

| Variable | Purpose | Default |
|----------|---------|---------|
| `TURN_KEY_ID` | Cloudflare Realtime API key ID | *(required for TURN)* |
| `TURN_API_TOKEN` | Cloudflare Realtime API token | *(required for TURN)* |
| `TURN_TTL` | Credential lifetime in seconds | `3600` |

Read in `xws/src/infrastructure/AbstractEnvSettings.ts:27-30`.

### 5b. Getting Cloudflare Realtime credentials

1. Sign up at [Cloudflare](https://dash.cloudflare.com) (free tier is
   available).
2. In the Cloudflare dashboard, go to **Realtime** → **API Tokens**.
3. Create a token with the **Realtime: Read** (or Read/Write) permission.
4. Copy the **Key ID** and the **API Token** value.
5. Put them in `xws/.env`:

```ini
TURN_KEY_ID=your_key_id_here
TURN_API_TOKEN=your_api_token_here
TURN_TTL=3600
```

6. Restart XWS.

### 5c. Verify

From a remote machine:

```bash
curl -s http://YOUR_SERVER:36000/turn | python -m json.tool
```

A successful response contains a `url` (STUN/TURN server address) and
`credential`. An empty or error response means the TURN vars are missing
or wrong.

> **TURN is optional for LAN play** (direct P2P works). It only matters
> for internet players behind restrictive NATs. If you skip it, those
> players will see "P2P connection failed" in-match.

---

## 6. Security checklist (public deployment)

| # | Item | Why |
|---|------|-----|
| 1 | **Set `WAR_ADMIN_KEY`** in the war backend `.env` | Without it, every `/war` endpoint on `:5000` is **completely open** — anyone can reset the war, roll seasons, toggle maintenance. The server logs a warning when unset. |
| 2 | **Restrict TCP `5000`** to your IP (or a VPN) | Even with `WAR_ADMIN_KEY`, fewer open ports = smaller attack surface. |
| 3 | **Mongo on loopback only** (`--bind_ip 127.0.0.1`) | Mongo has no auth by default. Exposing `27017` is a data-exfiltration / RCE risk. |
| 4 | **Set `xstorage=true`** in `xws/.env` | Required for profile/archive saves. (Not a security issue, but a functional one.) |
| 5 | **Use a strong `WAR_ADMIN_KEY`** | 32+ random chars. This is the only auth on the admin API. |
| 6 | **Keep XWS behind TLS for public use** | XWS runs plain HTTP by default (`SSL=false`). The XLive API carries session tokens. For a public server, front XWS with a TLS-terminating reverse proxy (Caddy, Nginx, Cloudflare) or set `SSL=true` with a valid cert. The UDP ports cannot be TLS-wrapped. |
| 7 | **XWS is XUID-trusting** | Any client can claim any XUID. Fine for a trusted community; an impersonation vector on a fully public server. There is no built-in auth beyond XUID. |
| 8 | **Don't forward `27017`** | Repeated because it's critical. |

---

## 7. Verification (from a remote machine)

Run these from a machine **outside** your network (or a phone on 4G):

```bash
# 1) XWS reachable
curl -s http://YOUR_SERVER:36000/whoami
# → should return JSON (or an XUID-error JSON, not a connection timeout)

# 2) War admin reachable
curl -s http://YOUR_SERVER:5000/war -H "x-admin-key: YOUR_KEY"
# → war state JSON

# 3) UDP services reachable (pick one)
# From the remote machine, run a quick UDP probe:
python -c "
import socket
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
s.settimeout(3)
s.sendto(b'\x00' * 4, ('YOUR_SERVER', 1207))
try:
    data, _ = s.recvfrom(4096)
    print('UDP 1207 OK, got', len(data), 'bytes')
except socket.timeout:
    print('UDP 1207 TIMEOUT — port not reachable')
"

# 4) TURN credentials (if configured)
curl -s http://YOUR_SERVER:36000/turn | python -m json.tool

# 5) In-game: launch the client, connect, enter the war
#    A clean connect fires:
#    GET /whoami → GET /title/534507D4/ports → POST /players
#    → GET .../services → profile saves → UDP 1207 (status)
#    → UDP 1215 (world = live war state)
#    If you see the world read, the stack is fully live.
```

---

## 8. Full port reference

| Port | Proto | Service | Must be public? | Notes |
|------|-------|---------|-----------------|-------|
| `36000` | TCP | XWS (XLive HTTP API) | **Yes** | Login, profile, archive, discovery, `/turn` |
| `1204` | UDP | Squad service | **Yes** | `squad-server.service.ts` |
| `1207` | UDP | Game/status service | **Yes** | `game-server.service.ts` |
| `1208` | UDP | Shop service | **Yes** | `shop-server.service.ts` |
| `1215` | UDP | World service | **Yes** | `world-server.service.ts` — live war state |
| `1216` | UDP | Area service | **Yes** | `area-server.service.ts` |
| `1255` | UDP | World sub-service | **Yes** | `world-server.service.ts` |
| `1257` | UDP | Shop sub-service | **Yes** | `shop-server.service.ts` |
| `1388` | UDP | Shop sub-service | **Yes** | `shop-server.service.ts` |
| `1395` | UDP | World sub-service | **Yes** | `world-server.service.ts` |
| `1397` | UDP | Shop sub-service | **Yes** | `shop-server.service.ts` |
| `5000` | TCP | Admin API | **No** (restrict) | Set `WAR_ADMIN_KEY`; firewall to admin IP |
| `27017` | TCP | MongoDB | **No** (loopback) | `--bind_ip 127.0.0.1` |
| *P2P/TURN* | UDP | Client↔Client relay | **No** (client-side) | STUN/TURN via Cloudflare Realtime; no server ports |

---

## 9. Troubleshooting

| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| Client times out connecting | `services.json` still has LAN IP | Change to public IP / DDNS hostname (§2) |
| Client connects to lobby but not to match | P2P blocked, no TURN | Configure TURN vars in `xws/.env` (§5) |
| All ports open, still can't connect | CGNAT on home connection | Switch to VPS (§4) or different ISP |
| `:5000/war` returns full state with no key | `WAR_ADMIN_KEY` unset | Set it in war backend `.env`, restart |
| In-match "server maintenance" countdown | Stale `war-state.json` from smoke tests | `POST /war/reset` before going public |
| XWS window crashes, port 36000 stuck | Orphaned `node.exe` | `stop-server.bat` (Windows) or `kill` the PID, then restart |
| UDP ports work locally but not remotely | Windows Firewall `profile=private` only | Re-add rules with `-Profile Any` (§3c) or cloud SG |

---

## See also

- `docs/SETUP.md` — full local/LAN setup guide (Mongo, XWS, war backend,
  client config, bring-up order).
- `docs/PROTOCOL.md` — byte-level wire contract for all 10 UDP services.
- `docs/WAR-BACKEND.md` — war design doc (P0–P4).
- `README.md` — project overview, config tables, admin API reference.
- `patches/README.md` — required XWS + client patches.
