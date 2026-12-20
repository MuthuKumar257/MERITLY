import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createBlanketRunApp } from './app.js';
import { getConfig } from './config/env.js';
import { errorResponse, HttpRequest } from './controllers/httpTypes.js';
import { routeRequest } from './routes/apiRouter.js';
import { logger } from './utils/logger.js';

if (process.env.NODE_ENV === 'production') {
  throw new Error('localServer.ts is for local development only; use AWS Lambda handler in production.');
}

// Set default local state file BEFORE getConfig() caches process.env
if (!process.env.LOCAL_STATE_FILE && process.env.STORAGE_MODE !== 'aws') {
  process.env.LOCAL_STATE_FILE = path.resolve(process.cwd(), 'data', 'meritly-local-state.json');
}

const cfg = getConfig();
const app = createBlanketRunApp();

function readRequestBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const maxBytes = 1024 * 1024;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function start() {
  const server = http.createServer(async (nodeReq, nodeRes) => {
    const requestId = (nodeReq.headers['x-request-id'] as string | undefined) || randomUUID();
    const url = new URL(nodeReq.url || '/', `http://${nodeReq.headers.host || 'localhost'}`);

    const query: Record<string, string | undefined> = {};
    for (const [k, v] of url.searchParams.entries()) {
      query[k] = v;
    }

    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(nodeReq.headers)) {
      headers[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
    }

    let rawBody = '';
    let parsedBody: unknown = {};
    try {
      if (nodeReq.method && !['GET', 'HEAD', 'OPTIONS'].includes(nodeReq.method.toUpperCase())) {
        rawBody = await readRequestBody(nodeReq);
        if (rawBody.trim()) {
          parsedBody = JSON.parse(rawBody);
        }
      }
    } catch (err) {
      const isTooLarge = err instanceof Error && err.message === 'Payload too large';
      const errRes = errorResponse(
        isTooLarge ? 413 : 400,
        isTooLarge ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON',
        isTooLarge ? 'Request body exceeds 1 MB limit' : 'Request body must be valid JSON',
        requestId,
      );
      nodeRes.writeHead(errRes.statusCode, {
        ...errRes.headers,
        'Access-Control-Allow-Origin': headers.origin || '*',
      });
      nodeRes.end(errRes.body);
      return;
    }

    const httpReq: HttpRequest = {
      method: (nodeReq.method || 'GET').toUpperCase(),
      path: url.pathname,
      query,
      headers,
      body: parsedBody,
      rawBody,
      sourceIp: nodeReq.socket.remoteAddress || '127.0.0.1',
      requestId,
    };

    const res = await routeRequest(app, httpReq, { includeCorsHeaders: true });
    nodeRes.writeHead(res.statusCode, res.headers);
    nodeRes.end(res.body);
  });

  server.listen(cfg.PORT, () => {
    logger.info('Meritly local API server listening', {
      port: cfg.PORT,
      storageMode: cfg.STORAGE_MODE,
      url: `http://localhost:${cfg.PORT}`,
    });
  });
}

start().catch((err) => {
  logger.error('Failed to start local server', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
