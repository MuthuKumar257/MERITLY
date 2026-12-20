import type { BlanketRunApp } from '../app.js';
import { assertRoles } from '../middleware/auth.js';
import {
  cancelDonationSchema,
  confirmAllocationSchema,
  createDonationSchema,
  paginationQuerySchema,
  recommendAllocationSchema,
  updateDonationSchema,
  verifyDonationSchema,
} from '../schemas/index.js';
import { DONATION_STATUSES, DonationStatus } from '../types/domain.js';
import { HttpRequest, HttpResponse, okResponse } from './httpTypes.js';

export class DonationAllocationController {
  constructor(private readonly app: BlanketRunApp) {}

  async listDonations(req: HttpRequest): Promise<HttpResponse> {
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const status = DONATION_STATUSES.includes(req.query.status as DonationStatus)
      ? (req.query.status as DonationStatus)
      : undefined;
    const result = await this.app.donations.listDonations(req.user!, {
      centreId: req.query.centreId,
      status,
      limit,
      cursor,
    });
    return okResponse(200, result, req.requestId);
  }

  async createDonation(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['DONOR', 'ADMIN']);
    const input = createDonationSchema.parse(req.body ?? {});
    const donation = await this.app.donations.createDonation(req.user!, input, req.requestId);
    return okResponse(201, donation, req.requestId);
  }

  async getDonation(req: HttpRequest, donationId: string): Promise<HttpResponse> {
    const donation = await this.app.donations.getDonationById(req.user!, donationId);
    return okResponse(200, donation, req.requestId);
  }

  async updateDonation(req: HttpRequest, donationId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['DONOR', 'ADMIN']);
    const input = updateDonationSchema.parse(req.body ?? {});
    const donation = await this.app.donations.updateDonation(req.user!, donationId, input, req.requestId);
    return okResponse(200, donation, req.requestId);
  }

  async cancelDonation(req: HttpRequest, donationId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['DONOR', 'ADMIN']);
    const input = cancelDonationSchema.parse(req.body ?? {});
    const donation = await this.app.donations.cancelDonation(req.user!, donationId, input.reason, req.requestId);
    return okResponse(200, donation, req.requestId);
  }

  async verifyDonation(req: HttpRequest, donationId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['COLLECTION_MANAGER', 'ADMIN']);
    const input = verifyDonationSchema.parse(req.body ?? {});
    const idemp = req.headers['idempotency-key'] ?? input.idempotencyKey;
    const result = await this.app.donations.handleVerificationAction(
      req.user!,
      donationId,
      { ...input, idempotencyKey: idemp },
      req.requestId,
    );
    return okResponse(200, result, req.requestId);
  }

  async recommendAllocations(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['COLLECTION_MANAGER', 'DONOR', 'ADMIN']);
    const input = recommendAllocationSchema.parse(req.body ?? {});
    const result = await this.app.allocations.recommend(req.user!, input);
    return okResponse(200, result, req.requestId);
  }

  async confirmAllocations(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['COLLECTION_MANAGER', 'DONOR', 'ADMIN']);
    const input = confirmAllocationSchema.parse(req.body ?? {});
    const idemp = req.headers['idempotency-key'] ?? input.idempotencyKey;
    const result = await this.app.allocations.confirmAllocations(
      req.user!,
      { ...input, idempotencyKey: idemp },
      req.requestId,
    );
    return okResponse(201, result, req.requestId);
  }

  async listAllocations(req: HttpRequest): Promise<HttpResponse> {
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const result = await this.app.allocations.listAllocations(req.user!, {
      requirementId: req.query.requirementId,
      donationId: req.query.donationId,
      centreId: req.query.centreId,
      limit,
      cursor,
    });
    return okResponse(200, result, req.requestId);
  }
}
