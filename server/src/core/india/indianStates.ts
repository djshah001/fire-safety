export type IndianStateEntry = {
  readonly code: string;
  readonly name: string;
};

/**
 * Official Indian States and Union Territories with 2-digit GST State Codes.
 * Used as the single shared server authority for dropdown lookups, state validation,
 * and GSTIN state-code matching.
 */
export const INDIAN_STATES: readonly IndianStateEntry[] = [
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '18', name: 'Assam' },
  { code: '10', name: 'Bihar' },
  { code: '04', name: 'Chandigarh' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '07', name: 'Delhi' },
  { code: '30', name: 'Goa' },
  { code: '24', name: 'Gujarat' },
  { code: '06', name: 'Haryana' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '20', name: 'Jharkhand' },
  { code: '29', name: 'Karnataka' },
  { code: '32', name: 'Kerala' },
  { code: '38', name: 'Ladakh' },
  { code: '31', name: 'Lakshadweep' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '27', name: 'Maharashtra' },
  { code: '14', name: 'Manipur' },
  { code: '17', name: 'Meghalaya' },
  { code: '15', name: 'Mizoram' },
  { code: '13', name: 'Nagaland' },
  { code: '21', name: 'Odisha' },
  { code: '34', name: 'Puducherry' },
  { code: '03', name: 'Punjab' },
  { code: '08', name: 'Rajasthan' },
  { code: '11', name: 'Sikkim' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '36', name: 'Telangana' },
  { code: '16', name: 'Tripura' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '19', name: 'West Bengal' },
] as const;

export const INDIAN_STATE_NAMES: readonly string[] = INDIAN_STATES.map((s) => s.name);

const STATE_BY_NORMALIZED_NAME = new Map<string, IndianStateEntry>(
  INDIAN_STATES.map((s) => [s.name.toLowerCase(), s]),
);

const STATE_BY_CODE = new Map<string, IndianStateEntry>(
  INDIAN_STATES.map((s) => [s.code, s]),
);

export function resolveIndianState(input: string): IndianStateEntry | undefined {
  const normalized = input.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!normalized) return undefined;
  return STATE_BY_NORMALIZED_NAME.get(normalized);
}

export function getIndianStateByGstin(gstin: string): IndianStateEntry | undefined {
  if (gstin.length < 2) return undefined;
  return STATE_BY_CODE.get(gstin.slice(0, 2));
}

export function gstinMatchesState(gstin: string, stateName: string): boolean {
  const state = resolveIndianState(stateName);
  if (!state || gstin.length < 2) return false;
  return gstin.slice(0, 2) === state.code;
}
