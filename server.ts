import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { WebSocketServer } from 'ws';
import { createApiApp } from './server/app.ts';
import {
  geminiVoiceManager,
  handleVoiceWebSocketConnection,
} from './server/geminiVoiceManager.ts';
import { googleSheetsStorage } from './server/googleSheetsStorage.ts';
import { groqManager } from './server/groqManager.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = createApiApp();

  // Mount Vite dev middleware in development or static dist in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const urlPath = (request.url ?? '').split('?')[0];
    if (urlPath === '/api/agent/voice') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        handleVoiceWebSocketConnection(ws);
      });
    } else {
      socket.destroy();
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    const textStatus = groqManager.getSafeStatus();
    const voiceStatus = geminiVoiceManager.getSafeStatus();
    const storageStatus = googleSheetsStorage.getSafeStatus();
    console.log(`WorkFlow Studio server running on http://0.0.0.0:${PORT}`);
    console.log(
      `[SmartestAgent/Text] Provider=${textStatus.provider} Model=${textStatus.model} Keys=${textStatus.configuredKeys} (${textStatus.configuredKeyNames.join(', ') || 'none'})${textStatus.warning ? ` | Warning: ${textStatus.warning}` : ''}`
    );
    console.log(
      `[SmartestAgent/Voice] Provider=${voiceStatus.provider} Model=${voiceStatus.preferredModel} Keys=${voiceStatus.configuredKeys} (${voiceStatus.configuredKeyNames.join(', ') || 'none'})${voiceStatus.warning ? ` | Warning: ${voiceStatus.warning}` : ''}`
    );
    console.log(
      `[SmartestAgent/Storage] Mode=${storageStatus.mode} OAuthReady=${storageStatus.oauthReady} Worksheets=${storageStatus.worksheets.length}`
    );
  });
}

void startServer();
