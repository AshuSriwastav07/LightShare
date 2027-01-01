<div align="center">

<img src="client/public/icon.svg" width="84" height="84" alt="LightShare logo" />

# LightShare

**Fast, private, device-to-device file & text sharing right in your browser.**  
Scan a QR code (or type a 6-character code) and bytes travel straight over WebRTC — no cloud uploads, no accounts, no file-size limits.

<p>
  <img alt="Node.js 20+" src="https://img.shields.io/badge/Node.js-20%2B-17734A?style=for-the-badge&logo=node.js&logoColor=white" />
  <img alt="React 18" src="https://img.shields.io/badge/React-18-C73A1D?style=for-the-badge&logo=react&logoColor=white" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-1F2A1E?style=for-the-badge&logo=typescript&logoColor=white" />
  <img alt="WebRTC P2P" src="https://img.shields.io/badge/WebRTC-P2P%20Encrypted-F5B301?style=for-the-badge&logo=webrtc&logoColor=1F2A1E" />
  <img alt="PWA Ready" src="https://img.shields.io/badge/PWA-Installable-F27BA5?style=for-the-badge" />
</p>

</div>

---

## Why LightShare?

Most file-sharing tools bounce your files through someone else's server. **LightShare** uses a tiny WebSocket signaling server only to introduce two devices. Once paired, **every single byte flows directly between them** over an encrypted WebRTC DataChannel, verified end-to-end with streaming **SHA-256**.

```mermaid
sequenceDiagram
    participant S as Sender (Laptop / Phone)
    participant W as Signaling Server (ws)
    participant R as Receiver (Phone / Laptop)

    S->>W: Create room (6-char code)
    S-->>R: Show QR code / pairing link
    R->>W: Join room with code
    W-->>S: Relay SDP offer / answer & ICE candidates
    W-->>R: Relay SDP offer / answer & ICE candidates
    Note over S,R: Direct encrypted WebRTC DataChannel opens
    S->>R: File bytes / text (chunked + SHA-256 verified)
    R-->>S: Progress ACKs & verification result
    Note over W: Server never sees file bytes or text
```

---

## Features

| Category | What's included |
| --- | --- |
| **Direct P2P Transfer** | Single ordered reliable `RTCDataChannel` over DTLS-encrypted WebRTC; server never touches your files |
| **Integrity Checks** | Streaming **SHA-256** via `hash-wasm` on both sender and receiver before marking files **Verified** |
| **Files & Text / Links** | Multi-file picker, drag-and-drop, **`Ctrl+V` paste** for files/screenshots, and a **Text / Link** mode with one-tap **Copy** & **Open link** |
| **Instant Pairing** | QR code + ticket-style **6-character code** + native camera scanner (`BarcodeDetector` with ZXing fallback) + **Share** button (`navigator.share`) |
| **Large-File Safe** | Receiver writes files `> 64 MB` to disk-backed **OPFS** when quota allows, with a clear **pre-transfer storage warning** if space is low |
| **Live Telemetry** | Real-time **Min / Avg / Max** speed tiles, live speed sparkline, route & RTT badge, and a **1-second CSV transfer log** (`Copy log`, preserved on cancel/error) |
| **Local History** | **Recent transfers** list stored strictly in `localStorage` on your device (names, sizes, direction, date only) |
| **Warm Glass UI** | Cream `#FFE4BD` frosted-glass design with Bricolage Grotesque & Figtree fonts, GPU-only animations paused during transfers, and `prefers-reduced-motion` support |
| **Installable PWA** | Offline-cached shell with an **Install app** button shown when your browser supports installation |
| **Built-in Diagnostics** | Hidden **`?bench=1`** benchmark mode to test raw DataChannel throughput, file read, SHA-256, and OPFS write speeds |

---

## Quick Start (Local Development)

**Requirements:** Node.js `20+` (note: `@zxing/library@0.23.0` emits an engine warning on Node 20, but installs and runs cleanly).

### 1. Start the signaling server

```bash
cd server
npm install
npm run dev        # listens on ws://0.0.0.0:8080
```

### 2. Start the client app (second terminal)

```bash
cd client
npm install
npm run dev        # https://localhost:5173 + prints a Network URL
```

### 3. Pair Laptop ↔ Phone (or Phone ↔ Phone)

1. Connect both devices to the **same Wi-Fi network** or a **phone hotspot**.
2. Open the **Network URL** Vite prints (e.g. `https://192.168.x.x:5173/`) on **every** device — **do not** use `localhost`, or the QR code will point the phone to itself.
3. Accept the local self-signed certificate warning (**Advanced → Proceed**).
4. On the sender, pick files (or switch to **Text / Link**) → **Create QR code**.
5. On the receiver, scan the QR code with the camera or type the 6-character code in the **Receive** tab.

> **Tip:** Installing LightShare as a PWA requires a trusted HTTPS certificate — install from your deployed site or a tunnel URL.

---

## Troubleshooting Connection & Speed

| Issue | What to try |
| --- | --- |
| **Phone can't reach the laptop** | Allow Node.js through your firewall on **Private networks** |
| **Public / college / office Wi-Fi blocks pairing** | These networks often enable AP/client isolation — switch to a **phone hotspot** |
| **Phone rejects self-signed WebSocket cert** | Use a tunnel: `npx cloudflared tunnel --url https://localhost:5173 --no-tls-verify` |
| **Slow transfer speed** | Use **5 GHz Wi-Fi / hotspot** instead of 2.4 GHz, keep devices near the router, and keep both screens awake with LightShare in the foreground |

---

## Built-in Benchmark Mode (`?bench=1`)

Append **`?bench=1`** to the app URL (or click **Diagnostics** in the footer) to measure each part of the pipeline separately:

- **(a) Raw DataChannel throughput** — paired in-memory transfer (no disk read, no SHA-256, no OPFS write) with a `16 / 64 / 128 / 256 KB` chunk sweep, `2/0.5`, `4/1`, `8/1 MB` watermarks, ICE candidate types, `sctp.maxMessageSize`, and RTT
- **(b) File read** — 4 MB slices with 1 read-ahead on any chosen file
- **(c) SHA-256** — pure in-memory `hash-wasm` throughput
- **(d) OPFS write** — compares `createWritable()` vs `createSyncAccessHandle()` in a Web Worker

Tap **Copy results** on each device to export the JSON report.

---

## Project Structure

```text
lightshare/
├── server/
│   └── src/
│       └── index.ts              # WebSocket signaling & room pairing (no file bytes)
└── client/
    ├── vite.config.ts            # Dev proxy (/ws), basic SSL, PWA manifest & Workbox
    ├── public/                   # App icons (SVG + PNG + apple-touch-icon)
    └── src/
        ├── App.tsx               # Layout, warm backdrop, sliding tabs, install prompt
        ├── index.css             # Warm glass tokens, animations, reduced-motion rules
        ├── main.tsx              # Variable fonts & service worker registration
        ├── hooks/
        │   └── useTransfer.ts    # Session lifecycle & cancel-preserves-log state
        ├── components/
        │   ├── SendPanel.tsx     # Files / Text mode, Ctrl+V paste, QR ticket, Share
        │   ├── ReceivePanel.tsx  # Camera scanner & code input wrapper
        │   ├── QrScanner.tsx     # BarcodeDetector + lazy ZXing QR decoder
        │   ├── CodeInput.tsx     # 6-character code entry boxes
        │   ├── Stepper.tsx       # 4-stage progress bar with travelling parcels
        │   ├── TransferView.tsx  # Min/Avg/Max stats, sparkline, Copy log, text view
        │   ├── InfoSections.tsx  # How it works, local history, tips/FAQ, footer
        │   └── BenchPanel.tsx    # ?bench=1 diagnostic UI
        └── lib/
            ├── session.ts        # WebRTC peer setup, stats polling, 1s CSV logger
            ├── sender.ts         # Read-ahead chunked sender + backpressure
            ├── receiver.ts       # Ordered receiver, SHA-256 verification, ACKs
            ├── storage.ts        # OPFS (> 64 MB) / memory sink + quota warning
            ├── progress.ts       # Throttled UI snapshots, rolling Min/Max, sparkline
            ├── fileStyle.ts      # File-type color & icon mapping
            ├── bench.ts          # Benchmark runners (raw DC, read, hash, OPFS)
            ├── room.ts           # Unbiased 6-char room ID generator & parser
            ├── format.ts         # Byte & ETA formatters
            ├── download.ts       # Browser download trigger
            └── types.ts          # Shared TypeScript interfaces
```

---

## Transfer Engine Tuning

Current defaults live in `client/src/lib/`:

- **Chunk size:** `Math.min(pc.sctp.maxMessageSize || 65536, 256 KB)` (`session.ts`)
- **Sender reads:** `4 MB` slab with 1 read-ahead (`sender.ts`)
- **Send backpressure:** `8 MB` high-water / `1 MB` low-water + `100 ms` fallback wakeup timer + `32 MB` unacknowledged window (`sender.ts`)
- **Receiver ACKs:** every `1 MB` (`receiver.ts`)
- **Storage:** OPFS `createWritable()` with `8 MB` flush batches for files `> 64 MB` (`storage.ts`); files `<= 64 MB` stay in memory

---

## Deployment

### Server (Render, Railway, or Fly.io)
- **Root directory:** `server`
- **Build command:** `npm install && npm run build`
- **Start command:** `npm start`
- **Health check:** `/health`
- **Environment variables:**
  - `ALLOWED_ORIGINS=https://your-app.vercel.app` *(comma-separated; leave empty only in local dev)*
  - `PORT` *(usually set automatically by the host)*
- Keep to **one instance** — pairing rooms are held in memory.

### Client (Vercel or Netlify)
- **Root directory:** `client`
- **Build command:** `npm run build`
- **Output directory:** `dist`
- **Environment variables:**
  - `VITE_SIGNALING_URL=wss://your-server.onrender.com`
- Redeploy after changing any `VITE_*` variable.

### Optional TURN Server (for strict NATs / firewalls)
Set `VITE_TURN_URL`, `VITE_TURN_USER`, and `VITE_TURN_PASS` in your client build environment.
> **Security note:** `VITE_*` variables are bundled into public client JavaScript — always use short-lived or bandwidth-limited TURN credentials. Relayed traffic uses internet data and is slower than direct LAN transfers.

---

## Known Limits

- Receiver OPFS storage typically needs free space of roughly **twice the file size**; otherwise the receiver warns you and falls back to memory.
- Dropping the connection restarts the transfer (no resume yet).
- Anyone with the 6-character code can join before a receiver pairs, so share pairing links/codes privately.
- Backgrounded phone tabs may be throttled or suspended by the OS — keep LightShare visible while transferring.
