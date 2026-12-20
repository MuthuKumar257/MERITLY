import type { BlanketRunApp } from '../app.js';
import { assertRoles } from '../middleware/auth.js';
import {
  changePasswordSchema,
  createAddressSchema,
  loginSchema,
  logoutSchema,
  paginationQuerySchema,
  refreshSchema,
  registerSchema,
  updateAddressSchema,
  updateProfileSchema,
} from '../schemas/index.js';
import { AppError } from '../types/domain.js';
import { HttpRequest, HttpResponse, okResponse } from './httpTypes.js';

export class AuthAndProfileController {
  constructor(private readonly app: BlanketRunApp) {}

  async register(req: HttpRequest): Promise<HttpResponse> {
    const input = registerSchema.parse(req.body ?? {});
    const result = await this.app.auth.register(input);
    return okResponse(201, result, req.requestId);
  }

  async login(req: HttpRequest): Promise<HttpResponse> {
    const input = loginSchema.parse(req.body ?? {});
    const result = await this.app.auth.login(input.email, input.password);
    return okResponse(200, result, req.requestId);
  }

  async refresh(req: HttpRequest): Promise<HttpResponse> {
    const input = refreshSchema.parse(req.body ?? {});
    const result = await this.app.auth.refresh(input.refreshToken);
    return okResponse(200, result, req.requestId);
  }

  async logout(req: HttpRequest): Promise<HttpResponse> {
    const actor = req.user;
    if (!actor) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    const input = logoutSchema.parse(req.body ?? {});
    const result = await this.app.auth.logout(actor, input.refreshToken);
    return okResponse(200, result, req.requestId);
  }

  async changePassword(req: HttpRequest): Promise<HttpResponse> {
    const actor = req.user!;
    assertRoles(actor, ['DONOR', 'VOLUNTEER', 'COLLECTION_MANAGER', 'SHELTER_MANAGER', 'ADMIN'], false);
    const input = changePasswordSchema.parse(req.body ?? {});
    const result = await this.app.auth.changePassword(
      actor,
      input.currentPassword,
      input.newPassword,
      req.requestId,
    );
    return okResponse(200, result, req.requestId);
  }

  async getMe(req: HttpRequest): Promise<HttpResponse> {
    const user = await this.app.users.getMe(req.user!.userId);
    return okResponse(200, user, req.requestId);
  }

  async updateMe(req: HttpRequest): Promise<HttpResponse> {
    const input = updateProfileSchema.parse(req.body ?? {});
    const user = await this.app.users.updateMe(req.user!, input, req.requestId);
    return okResponse(200, user, req.requestId);
  }

  async listAddresses(req: HttpRequest): Promise<HttpResponse> {
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const result = await this.app.addresses.listMyAddresses(req.user!, limit, cursor);
    return okResponse(200, result, req.requestId);
  }

  async createAddress(req: HttpRequest): Promise<HttpResponse> {
    const input = createAddressSchema.parse(req.body ?? {});
    const address = await this.app.addresses.createAddress(req.user!, input, req.requestId);
    return okResponse(201, address, req.requestId);
  }

  async updateAddress(req: HttpRequest, addressId: string): Promise<HttpResponse> {
    const input = updateAddressSchema.parse(req.body ?? {});
    const address = await this.app.addresses.updateAddress(req.user!, addressId, input, req.requestId);
    return okResponse(200, address, req.requestId);
  }

  async deleteAddress(req: HttpRequest, addressId: string): Promise<HttpResponse> {
    const result = await this.app.addresses.deleteAddress(req.user!, addressId, req.requestId);
    return okResponse(200, result, req.requestId);
  }
}
