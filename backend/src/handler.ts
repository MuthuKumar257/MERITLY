import { randomUUID } from 'node:crypto';
import { BlanketRunApp, createBlanketRunApp } from './app.js';
import { errorResponse, HttpRequest, HttpResponse } from './controllers/httpTypes.js';
import { routeRequest } from './routes/apiRouter.js';

export interface LambdaFunctionUrlEvent {
  version?: string;
  rawPath?: string;
  rawQueryString?: string;
  headers?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
  requestContext?: {
    requestId?: string;
    http?: {
      method?: string;
      path?: string;
      sourceIp?: string;
    };
  };
  body?: string | null;
  isBase64Encoded?: boolean;
}

const MAX_BODY_BYTES = 1024 * 1024;
let cachedApp: BlanketRunApp | null = null;

function getApp(): BlanketRunApp {
  if (!cachedApp) {
    cachedApp = createBlanketRunApp();
  }
  return cachedApp;
}

function parseBody(event: LambdaFunctionUrlEvent): unknown {
  if (!event.body) return {};
  const rawBuf = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64')
    : Buffer.from(event.body, 'utf8');
  if (rawBuf.byteLength > MAX_BODY_BYTES) {
    throw new Error('PAYLOAD_TOO_LARGE');
  }
  const raw = rawBuf.toString('utf8');
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

export async function handler(event: LambdaFunctionUrlEvent): Promise<HttpResponse> {
  const requestId =
    event.headers?.['x-request-id'] ||
    event.requestContext?.requestId ||
    randomUUID();

  let body: unknown = {};
  try {
    body = parseBody(event);
  } catch (err) {
    if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
      return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 1 MB limit', requestId);
    }
    return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON', requestId);
  }

  const method = (event.requestContext?.http?.method || 'GET').toUpperCase();
  const path = event.rawPath || event.requestContext?.http?.path || '/';

  const req: HttpRequest = {
    method,
    path,
    query: event.queryStringParameters ?? {},
    headers: event.headers ?? {},
    body,
    rawBody: event.body ?? undefined,
    sourceIp: event.requestContext?.http?.sourceIp || '0.0.0.0',
    requestId,
  };

  // On AWS Lambda Function URL, edge CORS configuration adds Access-Control-Allow-* headers;
  // avoid emitting duplicate CORS headers from Lambda itself unless running outside Lambda.
  const isLambdaRuntime = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
  return routeRequest(getApp(), req, { includeCorsHeaders: !isLambdaRuntime });
}
