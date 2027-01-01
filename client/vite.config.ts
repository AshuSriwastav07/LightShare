import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';

const server = {
  host: true,
  port: 5173,
  allowedHosts: ['.trycloudflare.com', '.ngrok-free.app'],
  proxy: {
    '/ws': { target: 'ws://localhost:8080', ws: true },
    '/transfer': { target: 'http://localhost:8080' },
  },
};

export default defineConfig({
  plugins: [
    react(),
    basicSsl(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'LightShare - P2P File Transfer',
        short_name: 'LightShare',
        description: 'Send files directly between your devices.',
        start_url: '/',
        display: 'standalone',
        theme_color: '#ffe4bd',
        background_color: '#ffe4bd',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png}'] },
    }),
  ],
  server,
  preview: server,
});
