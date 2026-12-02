import { activeCompanyProfile } from '../../config/profiles/index.js';
import { csrfCookieName, hasCompanyPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import {
  platformRepository,
  type ScopeContext,
} from './platform.repository.js';
import type { SearchEntityType } from './platform.schemas.js';

function toScopeContext(principal: AuthenticatedPrincipal): ScopeContext {
  return {
    companyId: principal.companyId,
    userId: principal.userId,
    isAdmin: hasCompanyPermission(principal, 'system.access.all'),
    permissions: new Set(principal.grants.map((g) => g.permissionCode)),
  };
}

export class PlatformService {
  async getBootstrap(principal: AuthenticatedPrincipal | null) {
    const { company, settings } = await platformRepository.getBootstrapBranding(
      principal?.companyId,
    );
    const companyName =
      settings?.legalName?.trim() ||
      settings?.tradeName?.trim() ||
      company?.name?.trim() ||
      activeCompanyProfile.defaults.defaultLegalName;
    const tradeName =
      settings?.tradeName?.trim() ||
      settings?.legalName?.trim() ||
      company?.name?.trim() ||
      activeCompanyProfile.defaults.defaultTradeName;
    const base = {
      companyName,
      tradeName,
      tagline: settings?.tagline?.trim() || null,
      profileKey: activeCompanyProfile.key,
      themeKey: activeCompanyProfile.themeKey,
      hasLogo: Boolean(settings?.logoStorageName),
      csrfCookieName,
    };
    if (!principal) {
      return base;
    }
    return {
      ...base,
      enabledModules: { ...activeCompanyProfile.enabledModules },
      capabilities: {
        hasLogo: base.hasLogo,
        isProductionCommercialEnabled: Boolean(settings?.isProductionCommercialEnabled),
      },
    };
  }

  async search(
    principal: AuthenticatedPrincipal,
    query: string,
    types: SearchEntityType[],
  ) {
    return platformRepository.globalSearch(toScopeContext(principal), query, types);
  }

  async listPendingApprovals(
    principal: AuthenticatedPrincipal,
    moduleFilter: 'all' | 'engineering' | 'procurement' | 'execution' | 'finance' | 'amc',
    limit: number,
  ) {
    return platformRepository.listPendingApprovals(
      toScopeContext(principal),
      moduleFilter,
      limit,
    );
  }

  async getDashboardSummary(principal: AuthenticatedPrincipal) {
    return platformRepository.getDashboardSummary(toScopeContext(principal));
  }

  async handleMessagingWebhook(
    provider: string,
    payload: {
      providerMessageId?: string;
      messageId?: string;
      requestId?: string;
      request_id?: string;
      status?: string;
      event?: string;
      reason?: string;
      error?: string;
      errorMessage?: string;
      deliveredAt?: string;
    },
    rawPayload: Record<string, unknown>,
  ) {
    return platformRepository.recordMessagingWebhook(provider, payload, rawPayload);
  }
}

export const platformService = new PlatformService();
