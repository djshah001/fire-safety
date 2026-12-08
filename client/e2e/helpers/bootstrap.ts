export const allEnabledModules = {
  crm: true,
  masters: true,
  engineering: true,
  projects: true,
  procurement: true,
  inventory: true,
  execution: true,
  quality: true,
  finance: true,
  amc: true,
} as const;

export function makeE2eBootstrapPayload(authenticated = true) {
  return {
    companyName: 'Fire Safety',
    tradeName: 'Fire Safety',
    tagline: null,
    profileKey: 'fire_relief',
    themeKey: 'cobalt',
    hasLogo: false,
    csrfCookieName: 'fs_csrf',
    ...(authenticated
      ? {
          enabledModules: allEnabledModules,
          capabilities: { hasLogo: false, isProductionCommercialEnabled: true },
        }
      : {}),
  };
}
