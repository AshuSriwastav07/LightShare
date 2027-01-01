# LightShare

Send files directly between phones and laptops. Scan a QR code, and bytes travel over WebRTC.
The server only introduces the two devices; it never sees a file.

## 1. Run it (Node 20+)

Terminal 1:

    cd server
    npm install
    npm run dev        # ws://localhost:8080

Terminal 2:

    cd client
    npm install
    npm run dev        # https://localhost:5173, also prints a Network URL

## 2. Test Phone <-> Laptop and Phone <-> Phone

1. Connect the laptop and phone(s) to the same Wi-Fi, or to one phone's hotspot.
2. On **every** device open the Network URL, e.g. `https://192.168.1.20:5173`
   (not `localhost`, or the QR code will point the phone at itself).
3. Accept the certificate warning (Advanced > Proceed). It is a self-signed development certificate.
4. Sender: choose files > Create QR code. Receiver: scan with the system camera, or use the Receive tab.

The laptop must stay on because it runs the server. For Phone <-> Phone, both phones open the laptop's URL.

If it does not connect:
- Allow Node.js through the laptop firewall (private networks).
- Guest, college and office Wi-Fi often block device-to-device traffic. Use a hotspot.
- If a phone refuses the secure WebSocket on the self-signed certificate, use a tunnel:
  `npx cloudflared tunnel --url https://localhost:5173 --no-tls-verify`

**Installing as an app** needs a trusted certificate, so install from the deployed site or a tunnel URL.

## 3. Deploy

**Server (Render, Railway or Fly.io)**
- Root directory: `server`
- Build: `npm install && npm run build`  Start: `npm start`
- Environment: `ALLOWED_ORIGINS=https://your-app.vercel.app` (`PORT` is usually set by the host)
- Health check path: `/health`
- Keep it to one instance: rooms are held in memory.
- Free tiers may sleep when idle, which delays the first connection.

**Client (Vercel or Netlify)**
- Root directory: `client`, build `npm run build`, output `dist`
- Environment: `VITE_SIGNALING_URL=wss://your-server.onrender.com`
- Redeploy after changing any `VITE_` variable.

## Speed

- Files go at the speed of your Wi-Fi. A 5 GHz network, or a 5 GHz hotspot, is much faster than 2.4 GHz.
- The badge shows **Local network** when no internet data is used.
- Keep both screens on and the app in front. Phones pause background tabs.

Engine tuning lives at the top of `client/src/lib/sender.ts`: 4 MB disk reads with read-ahead,
chunks up to 256 KB, an 8 MB send buffer and a 32 MB receiver window.

## Large files and limits

- The receiver writes to private on-disk storage (OPFS) when the browser supports it, and needs
  free space of about twice the file size. Otherwise it holds the file in memory, so very large
  files can fail on older phones.
- A dropped connection restarts the transfer; there is no resume yet.
- Anyone with the code can receive the files until a receiver joins, so share it privately.

## Changes from the original brief

- STUN addresses corrected to `stun.l.google.com:19302`.
- SHA-256 uses `hash-wasm`, because Web Crypto cannot hash a multi-GB file piece by piece.
- Larger buffers and chunks than specified.
- A receiver acknowledgement keeps memory bounded and shows real delivered progress.

## TURN (optional)

Set `VITE_TURN_URL`, `VITE_TURN_USER`, `VITE_TURN_PASS` for strict networks. These values are visible
in the browser bundle, so use limited credentials. Relayed traffic uses internet data and is slower.
