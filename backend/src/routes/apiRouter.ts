import { ZodError } from 'zod';
import type { BlanketRunApp } from '../app.js';
import { getConfig } from '../config/env.js';
import { AuthAndProfileController } from '../controllers/authController.js';
import { DeliveryAdminController } from '../controllers/deliveryAdminController.js';
import { DonationAllocationController } from '../controllers/donationAllocationController.js';
import { errorResponse, HttpRequest, HttpResponse, okResponse } from '../controllers/httpTypes.js';
import { OrgRequirementController } from '../controllers/orgRequirementController.js';
import { authenticateRequest } from '../middleware/auth.js';
import { AppError } from '../types/domain.js';
import { logger } from '../utils/logger.js';

export interface RouteOptions {
  includeCorsHeaders?: boolean;
}

function buildCorsHeaders(originHeader: string | undefined): Record<string, string> {
  const cfg = getConfig();
  const allowed = cfg.ALLOWED_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type,Idempotency-Key,X-Request-Id',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };

  if (allowed.includes('*')) {
    headers['Access-Control-Allow-Origin'] = originHeader || '*';
  } else if (originHeader && allowed.includes(originHeader)) {
    headers['Access-Control-Allow-Origin'] = originHeader;
  } else if (allowed[0]) {
    headers['Access-Control-Allow-Origin'] = allowed[0];
  }

  return headers;
}

function attachHeaders(res: HttpResponse, extra: Record<string, string>): HttpResponse {
  return {
    ...res,
    headers: {
      ...res.headers,
      ...extra,
    },
  };
}

function matchPath(pattern: string, path: string): Record<string, string> | null {
  const pParts = pattern.split('/').filter(Boolean);
  const rParts = path.split('/').filter(Boolean);
  if (pParts.length !== rParts.length) return null;

  const params: Record<string, string> = {};
  for (let i = 0; i < pParts.length; i += 1) {
    const p = pParts[i]!;
    const r = rParts[i]!;
    if (p.startsWith(':')) {
      params[p.slice(1)] = decodeURIComponent(r);
    } else if (p !== r) {
      return null;
    }
  }
  return params;
}

export async function routeRequest(
  app: BlanketRunApp,
  req: HttpRequest,
  options: RouteOptions = {},
): Promise<HttpResponse> {
  const includeCors = options.includeCorsHeaders ?? false;
  const corsHeaders = includeCors
    ? buildCorsHeaders(req.headers.origin ?? req.headers.Origin)
    : {};

  if (req.method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        ...corsHeaders,
        'X-Request-Id': req.requestId,
      },
      body: '',
    };
  }

  const respond = (res: HttpResponse) => attachHeaders(res, corsHeaders);
  const normalizedPath = req.path.replace(/\/+$/, '') || '/';

  try {
    // Health checks (public, minimal non-sensitive response)
    if (req.method === 'GET' && (normalizedPath === '/health' || normalizedPath === '/api/v1/health')) {
      return respond(
        okResponse(
          200,
          {
            status: 'ok',
            service: 'meritly-api',
            timestamp: new Date().toISOString(),
          },
          req.requestId,
        ),
      );
    }

    // Application-level IP rate limiting
    app.rateLimiter.check(`ip:${req.sourceIp}`);

    const authCtrl = new AuthAndProfileController(app);
    const orgCtrl = new OrgRequirementController(app);
    const donCtrl = new DonationAllocationController(app);
    const delCtrl = new DeliveryAdminController(app);

    // Public endpoints with stricter brute-force rate limiting on auth routes
    if (req.method === 'GET' && normalizedPath === '/api/v1/public/impact') {
      return respond(await delCtrl.getPublicImpact(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/auth/register') {
      app.authRateLimiter.check(`auth:register:${req.sourceIp}`);
      return respond(await authCtrl.register(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/auth/login') {
      const emailKey =
        req.body && typeof req.body === 'object' && typeof (req.body as { email?: unknown }).email === 'string'
          ? (req.body as { email: string }).email.trim().toLowerCase()
          : 'unknown';
      app.authRateLimiter.check(`auth:login:${req.sourceIp}:${emailKey}`);
      return respond(await authCtrl.login(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/auth/refresh') {
      app.authRateLimiter.check(`auth:refresh:${req.sourceIp}`);
      return respond(await authCtrl.refresh(req));
    }

    // Authenticate all remaining /api/v1 routes
    const authHeader = req.headers.authorization ?? req.headers.Authorization;
    req.user = await authenticateRequest(authHeader, app.repo);

    // Auth & Profile routes
    if (req.method === 'POST' && normalizedPath === '/api/v1/auth/logout') {
      return respond(await authCtrl.logout(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/auth/change-password') {
      return respond(await authCtrl.changePassword(req));
    }
    if (req.method === 'GET' && (normalizedPath === '/api/v1/auth/me' || normalizedPath === '/api/v1/users/me')) {
      return respond(await authCtrl.getMe(req));
    }
    if (req.method === 'PATCH' && (normalizedPath === '/api/v1/auth/me' || normalizedPath === '/api/v1/users/me')) {
      return respond(await authCtrl.updateMe(req));
    }

    // Addresses
    if (req.method === 'GET' && normalizedPath === '/api/v1/addresses') {
      return respond(await authCtrl.listAddresses(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/addresses') {
      return respond(await authCtrl.createAddress(req));
    }
    let params = matchPath('/api/v1/addresses/:id', normalizedPath);
    if (params) {
      if (req.method === 'PATCH') return respond(await authCtrl.updateAddress(req, params.id!));
      if (req.method === 'DELETE') return respond(await authCtrl.deleteAddress(req, params.id!));
    }

    // Collection Centres
    if (req.method === 'GET' && normalizedPath === '/api/v1/collection-centres') {
      return respond(await orgCtrl.listCollectionCentres(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/collection-centres') {
      return respond(await orgCtrl.createCollectionCentre(req));
    }
    params = matchPath('/api/v1/collection-centres/:id', normalizedPath);
    if (params && req.method === 'PATCH') {
      return respond(await orgCtrl.updateCollectionCentre(req, params.id!));
    }

    // Shelters
    if (req.method === 'GET' && normalizedPath === '/api/v1/shelters') {
      return respond(await orgCtrl.listShelters(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/shelters') {
      return respond(await orgCtrl.createShelter(req));
    }
    params = matchPath('/api/v1/shelters/:id', normalizedPath);
    if (params && req.method === 'PATCH') {
      return respond(await orgCtrl.updateShelter(req, params.id!));
    }

    // Requirements
    if (req.method === 'GET' && normalizedPath === '/api/v1/requirements') {
      return respond(await orgCtrl.listRequirements(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/requirements') {
      return respond(await orgCtrl.createRequirement(req));
    }
    params = matchPath('/api/v1/requirements/:id', normalizedPath);
    if (params && req.method === 'PATCH') {
      return respond(await orgCtrl.updateRequirement(req, params.id!));
    }
    params = matchPath('/api/v1/requirements/:id/cancel', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await orgCtrl.cancelRequirement(req, params.id!));
    }

    // Inventory
    if (req.method === 'GET' && normalizedPath === '/api/v1/inventory') {
      return respond(await orgCtrl.listInventory(req));
    }
    if (req.method === 'GET' && normalizedPath === '/api/v1/inventory/transactions') {
      return respond(await orgCtrl.listInventoryTransactions(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/inventory/adjust') {
      return respond(await orgCtrl.adjustInventory(req));
    }

    // Donations
    if (req.method === 'GET' && normalizedPath === '/api/v1/donations') {
      return respond(await donCtrl.listDonations(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/donations') {
      return respond(await donCtrl.createDonation(req));
    }
    params = matchPath('/api/v1/donations/:id', normalizedPath);
    if (params) {
      if (req.method === 'GET') return respond(await donCtrl.getDonation(req, params.id!));
      if (req.method === 'PATCH') return respond(await donCtrl.updateDonation(req, params.id!));
    }
    params = matchPath('/api/v1/donations/:id/cancel', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await donCtrl.cancelDonation(req, params.id!));
    }
    params = matchPath('/api/v1/donations/:id/verify', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await donCtrl.verifyDonation(req, params.id!));
    }

    // Allocations
    if (req.method === 'POST' && normalizedPath === '/api/v1/allocations/recommend') {
      return respond(await donCtrl.recommendAllocations(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/allocations/confirm') {
      return respond(await donCtrl.confirmAllocations(req));
    }
    if (req.method === 'GET' && normalizedPath === '/api/v1/allocations') {
      return respond(await donCtrl.listAllocations(req));
    }

    // Delivery Tasks
    if (req.method === 'GET' && normalizedPath === '/api/v1/delivery-tasks') {
      return respond(await delCtrl.listTasks(req));
    }
    if (req.method === 'GET' && normalizedPath === '/api/v1/delivery-tasks/nearby') {
      return respond(await delCtrl.listNearbyTasks(req));
    }
    params = matchPath('/api/v1/delivery-tasks/:id', normalizedPath);
    if (params && req.method === 'GET') {
      return respond(await delCtrl.getTask(req, params.id!));
    }
    params = matchPath('/api/v1/delivery-tasks/:id/claim', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await delCtrl.claimTask(req, params.id!));
    }
    params = matchPath('/api/v1/delivery-tasks/:id/schedule-pickup', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await delCtrl.schedulePickup(req, params.id!));
    }
    params = matchPath('/api/v1/delivery-tasks/:id/cancel', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await delCtrl.cancelTask(req, params.id!));
    }
    params = matchPath('/api/v1/delivery-tasks/:id/verify-pickup', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await delCtrl.verifyPickup(req, params.id!));
    }
    params = matchPath('/api/v1/delivery-tasks/:id/start', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await delCtrl.startDelivery(req, params.id!));
    }
    params = matchPath('/api/v1/delivery-tasks/:id/confirm-delivery', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await delCtrl.confirmDelivery(req, params.id!));
    }
    params = matchPath('/api/v1/delivery-tasks/:id/resolve-dispute', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await delCtrl.resolveDispute(req, params.id!));
    }

    // Notifications
    if (req.method === 'GET' && normalizedPath === '/api/v1/notifications') {
      return respond(await delCtrl.listNotifications(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/notifications/read-all') {
      return respond(await delCtrl.markAllNotificationsRead(req));
    }
    params = matchPath('/api/v1/notifications/:id/read', normalizedPath);
    if (params && req.method === 'PATCH') {
      return respond(await delCtrl.markNotificationRead(req, params.id!));
    }

    // Administration
    if (req.method === 'GET' && normalizedPath === '/api/v1/admin/users') {
      return respond(await delCtrl.listUsers(req));
    }
    params = matchPath('/api/v1/admin/users/:id/status', normalizedPath);
    if (params && req.method === 'PATCH') {
      return respond(await delCtrl.updateUserStatus(req, params.id!));
    }
    params = matchPath('/api/v1/admin/users/:id/reset-password', normalizedPath);
    if (params && req.method === 'POST') {
      return respond(await delCtrl.adminResetPassword(req, params.id!));
    }
    if (req.method === 'GET' && normalizedPath === '/api/v1/admin/audit-logs') {
      return respond(await delCtrl.listAuditLogs(req));
    }
    if (req.method === 'POST' && normalizedPath === '/api/v1/admin/cleanup-reservations') {
      return respond(await delCtrl.cleanupReservations(req));
    }
    if (req.method === 'GET' && normalizedPath === '/api/v1/admin/settings') {
      return respond(await delCtrl.getSettings(req));
    }
    if (req.method === 'PATCH' && normalizedPath === '/api/v1/admin/settings') {
      return respond(await delCtrl.updateSettings(req));
    }

    // Analytics
    if (req.method === 'GET' && normalizedPath === '/api/v1/analytics/summary') {
      return respond(await delCtrl.getAnalyticsSummary(req));
    }

    return respond(errorResponse(404, 'ROUTE_NOT_FOUND', `No route matches ${req.method} ${normalizedPath}`, req.requestId));
  } catch (err) {
    if (err instanceof ZodError) {
      return respond(
        errorResponse(
          400,
          'VALIDATION_ERROR',
          err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
          req.requestId,
          err.issues,
        ),
      );
    }

    if (err instanceof AppError) {
      return respond(errorResponse(err.statusCode, err.code, err.message, req.requestId, err.details));
    }

    logger.error('Unhandled request failure', {
      requestId: req.requestId,
      path: normalizedPath,
      method: req.method,
      error: err instanceof Error ? err.message : String(err),
    });

    return respond(
      errorResponse(500, 'INTERNAL_ERROR', 'An unexpected internal error occurred', req.requestId),
    );
  }
}
