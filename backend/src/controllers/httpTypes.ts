import { AuthenticatedUser } from '../types/domain.js';

export interface HttpRequest {
  method: string;
  path: string;
  query: Record<string, string | undefined>;
  headers: Record<string, string | undefined>;
  body: unknown;
  rawBody?: string;
  sourceIp: string;
  requestId: string;
  user?: AuthenticatedUser & { sessionId?: string };
}

export interface HttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cache-Control': 'no-store',
};

export function okResponse(
  statusCode: number,
  data: unknown,
  requestId: string,
  extraHeaders: Record<string, string> = {},
): HttpResponse {
  return {
    statusCode,
    headers: {
      ...SECURITY_HEADERS,
      'X-Request-Id': requestId,
      ...extraHeaders,
    },
    body: JSON.stringify({
      success: true,
      data,
      requestId,
    }),
  };
}

export function errorResponse(
  statusCode: number,
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
  extraHeaders: Record<string, string> = {},
): HttpResponse {
  return {
    statusCode,
    headers: {
      ...SECURITY_HEADERS,
      'X-Request-Id': requestId,
      ...extraHeaders,
    },
    body: JSON.stringify({
      success: false,
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
      requestId,
    }),
  };
}
