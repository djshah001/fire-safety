import { env } from '../env.js';
import { fireReliefProfile } from './fireRelief.profile.js';
import { kanhaFireSafetyProfile } from './kanhaFireSafety.profile.js';
import {
  validateCompanyProfile,
  type CompanyProfile,
  type CompanyProfileKey,
} from './profile.schema.js';

export {
  brandThemeKeys,
  companyProfileKeys,
  companyProfileSchema,
  MODULE_DEPENDENCIES,
  moduleKeys,
  validateCompanyProfile,
  weekdayCodes,
  type BrandThemeKey,
  type CompanyProfile,
  type CompanyProfileKey,
  type ModuleKey,
  type TemplateMap,
  type WeekdayCode,
} from './profile.schema.js';

export const COMPANY_PROFILES: Record<CompanyProfileKey, CompanyProfile> = {
  fire_relief: validateCompanyProfile(fireReliefProfile),
  kanha_fire_safety: validateCompanyProfile(kanhaFireSafetyProfile),
};

export function getCompanyProfile(key: CompanyProfileKey): CompanyProfile {
  return COMPANY_PROFILES[key];
}

export const activeCompanyProfile: CompanyProfile = getCompanyProfile(env.COMPANY_PROFILE_KEY);
