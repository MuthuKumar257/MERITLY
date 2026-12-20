import type { BlanketRunApp } from '../app.js';
import { assertRoles } from '../middleware/auth.js';
import {
  cancelRequirementSchema,
  createCollectionCentreSchema,
  createRequirementSchema,
  createShelterSchema,
  damageOrLostReportSchema,
  paginationQuerySchema,
  updateCollectionCentreSchema,
  updateRequirementSchema,
  updateShelterSchema,
} from '../schemas/index.js';
import { ITEM_CATEGORIES, ItemCategory } from '../types/domain.js';
import { HttpRequest, HttpResponse, okResponse } from './httpTypes.js';

function parseOptionalCategory(raw: string | undefined): ItemCategory | undefined {
  if (!raw) return undefined;
  return ITEM_CATEGORIES.includes(raw as ItemCategory) ? (raw as ItemCategory) : undefined;
}

export class OrgRequirementController {
  constructor(private readonly app: BlanketRunApp) {}

  async listCollectionCentres(req: HttpRequest): Promise<HttpResponse> {
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const status = req.query.verifiedOnly === 'true' ? 'VERIFIED' : req.query.status;
    const managerId = req.query.mine === 'true' && req.user ? req.user.userId : req.query.managerId;
    const result = await this.app.orgs.listCollectionCentres({
      status,
      managerId,
      limit,
      cursor,
    });
    return okResponse(200, result, req.requestId);
  }

  async createCollectionCentre(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['COLLECTION_MANAGER', 'ADMIN']);
    const input = createCollectionCentreSchema.parse(req.body ?? {});
    const centre = await this.app.orgs.createCollectionCentre(req.user!, input, req.requestId);
    return okResponse(201, centre, req.requestId);
  }

  async updateCollectionCentre(req: HttpRequest, centreId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['COLLECTION_MANAGER', 'ADMIN']);
    const input = updateCollectionCentreSchema.parse(req.body ?? {});
    const centre = await this.app.orgs.updateCollectionCentre(req.user!, centreId, input, req.requestId);
    return okResponse(200, centre, req.requestId);
  }

  async listShelters(req: HttpRequest): Promise<HttpResponse> {
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const status = req.query.verifiedOnly === 'true' ? 'VERIFIED' : req.query.status;
    const managerId = req.query.mine === 'true' && req.user ? req.user.userId : req.query.managerId;
    const result = await this.app.orgs.listShelters({
      status,
      managerId,
      limit,
      cursor,
    });
    return okResponse(200, result, req.requestId);
  }

  async createShelter(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['SHELTER_MANAGER', 'ADMIN']);
    const input = createShelterSchema.parse(req.body ?? {});
    const shelter = await this.app.orgs.createShelter(req.user!, input, req.requestId);
    return okResponse(201, shelter, req.requestId);
  }

  async updateShelter(req: HttpRequest, shelterId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['SHELTER_MANAGER', 'ADMIN']);
    const input = updateShelterSchema.parse(req.body ?? {});
    const shelter = await this.app.orgs.updateShelter(req.user!, shelterId, input, req.requestId);
    return okResponse(200, shelter, req.requestId);
  }

  async listRequirements(req: HttpRequest): Promise<HttpResponse> {
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const result = await this.app.requirements.listRequirements(req.user!, {
      shelterId: req.query.shelterId,
      activeOnly: req.query.activeOnly === 'true',
      limit,
      cursor,
    });
    return okResponse(200, result, req.requestId);
  }

  async createRequirement(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['SHELTER_MANAGER', 'ADMIN']);
    const input = createRequirementSchema.parse(req.body ?? {});
    const requirement = await this.app.requirements.createRequirement(req.user!, input, req.requestId);
    return okResponse(201, requirement, req.requestId);
  }

  async updateRequirement(req: HttpRequest, requirementId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['SHELTER_MANAGER', 'ADMIN']);
    const input = updateRequirementSchema.parse(req.body ?? {});
    const requirement = await this.app.requirements.updateRequirement(
      req.user!,
      requirementId,
      input,
      req.requestId,
    );
    return okResponse(200, requirement, req.requestId);
  }

  async cancelRequirement(req: HttpRequest, requirementId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['SHELTER_MANAGER', 'ADMIN']);
    const input = cancelRequirementSchema.parse(req.body ?? {});
    const requirement = await this.app.requirements.cancelRequirement(
      req.user!,
      requirementId,
      input.reason,
      req.requestId,
    );
    return okResponse(200, requirement, req.requestId);
  }

  async listInventory(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['COLLECTION_MANAGER', 'ADMIN']);
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const result = await this.app.inventory.listInventory(req.user!, {
      centreId: req.query.centreId,
      category: parseOptionalCategory(req.query.category),
      limit,
      cursor,
    });
    return okResponse(200, result, req.requestId);
  }

  async listInventoryTransactions(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['COLLECTION_MANAGER', 'ADMIN']);
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const result = await this.app.inventory.listTransactions(req.user!, {
      centreId: req.query.centreId,
      category: parseOptionalCategory(req.query.category),
      limit,
      cursor,
    });
    return okResponse(200, result, req.requestId);
  }

  async adjustInventory(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['COLLECTION_MANAGER', 'ADMIN']);
    const input = damageOrLostReportSchema.parse(req.body ?? {});
    const idemp = req.headers['idempotency-key'] ?? input.idempotencyKey;
    const inv = await this.app.inventory.reportDamagedOrLost(
      req.user!,
      { ...input, idempotencyKey: idemp },
      req.requestId,
    );
    return okResponse(200, inv, req.requestId);
  }
}
