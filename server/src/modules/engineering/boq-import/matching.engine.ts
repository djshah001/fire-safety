import type {
  BoqImportCandidate,
  BoqImportParseSummary,
  BoqImportParsedRow,
} from './boqImport.types.js';
import type { WorkerExtractedRow } from './excel-worker.js';

export type MatchingMasterItem = {
  id: string;
  code: string;
  name: string;
  specification: string | null;
  categoryId: string;
  categoryName: string;
  unitId: string;
  unitSymbol: string;
};

export type MatchingCompanyUnit = {
  id: string;
  code: string;
  name: string;
  nameNormalized: string;
  symbol: string;
  allowFractional: boolean;
};

export type MatchingUnitAlias = {
  aliasNormalized: string;
  unitId: string;
};

const RESERVED_RATE_ONLY_TOKENS = new Set(['ro', 'r/o', 'r.o', 'rate only', 'rate-only', 'rateonly']);
const AMBIGUOUS_UNIT_TOKENS = new Set(['m', 'mt']);
const NUMBER_UNIT_TOKENS = new Set(['nos', 'no', 'each', 'ea']);
export const FORBIDDEN_PERSISTENT_ALIAS_TOKENS = new Set([
  'ro',
  'r/o',
  'r.o',
  'rate only',
  'rate-only',
  'rateonly',
  'mt',
  'm',
]);

export function normalizeUnitToken(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s*\.+\s*$/, '');
  if (!trimmed) return null;
  if (trimmed === 'nos' || trimmed === 'no' || trimmed === 'each' || trimmed === 'ea') return 'nos';
  return trimmed;
}

export function isForbiddenUnitAliasToken(token: string): boolean {
  const norm = normalizeUnitToken(token);
  if (!norm) return true;
  if (FORBIDDEN_PERSISTENT_ALIAS_TOKENS.has(norm)) return true;
  const noDots = norm.replace(/[.]/g, '').trim();
  return FORBIDDEN_PERSISTENT_ALIAS_TOKENS.has(noDots);
}

function lookupUnit(
  normalized: string,
  aliasMap: Map<string, MatchingCompanyUnit>,
  directUnitMap: Map<string, MatchingCompanyUnit>,
): { unit: MatchingCompanyUnit; status: 'alias_matched' | 'matched' } | null {
  const noDots = normalized.replace(/\.+$/g, '').trim();
  const viaAlias = aliasMap.get(normalized) ?? (noDots ? aliasMap.get(noDots) : undefined);
  if (viaAlias) return { unit: viaAlias, status: 'alias_matched' };

  const direct = directUnitMap.get(normalized) ?? (noDots ? directUnitMap.get(noDots) : undefined);
  if (direct) return { unit: direct, status: 'matched' };

  return null;
}

function findNumberUnit(directUnitMap: Map<string, MatchingCompanyUnit>): MatchingCompanyUnit | null {
  const unique = new Map<string, MatchingCompanyUnit>();
  for (const unit of directUnitMap.values()) unique.set(unit.id, unit);
  for (const unit of unique.values()) {
    const code = unit.code.trim().toUpperCase();
    const symbol = unit.symbol.trim().toLowerCase();
    const name = unit.nameNormalized.trim().toLowerCase();
    if (code.includes('NOS') || symbol === 'nos' || symbol === 'no' || name === 'number') {
      return unit;
    }
  }
  return null;
}

export function resolveUnitToken(
  rawUnit: string | null,
  isRateOnly: boolean,
  aliasMap: Map<string, MatchingCompanyUnit>,
  directUnitMap: Map<string, MatchingCompanyUnit>,
): {
  normalizedUnitToken: string | null;
  resolvedUnitId: string | null;
  resolvedUnitSymbol: string | null;
  unitResolutionStatus: BoqImportParsedRow['unitResolutionStatus'];
} {
  const normalized = normalizeUnitToken(rawUnit);
  const noDots = normalized ? normalized.replace(/\.+$/g, '').trim() : '';

  if (normalized && NUMBER_UNIT_TOKENS.has(normalized)) {
    const numberUnit = findNumberUnit(directUnitMap);
    if (numberUnit) {
      return {
        normalizedUnitToken: normalized,
        resolvedUnitId: numberUnit.id,
        resolvedUnitSymbol: numberUnit.symbol,
        unitResolutionStatus: 'alias_matched',
      };
    }
  }

  if (isRateOnly || (normalized && RESERVED_RATE_ONLY_TOKENS.has(normalized))) {
    if (normalized && !RESERVED_RATE_ONLY_TOKENS.has(normalized)) {
      if (!AMBIGUOUS_UNIT_TOKENS.has(normalized) && !AMBIGUOUS_UNIT_TOKENS.has(noDots)) {
        const hit = lookupUnit(normalized, aliasMap, directUnitMap);
        if (hit) {
          return {
            normalizedUnitToken: normalized,
            resolvedUnitId: hit.unit.id,
            resolvedUnitSymbol: hit.unit.symbol,
            unitResolutionStatus: hit.status,
          };
        }
      }
    }
    return {
      normalizedUnitToken: normalized,
      resolvedUnitId: null,
      resolvedUnitSymbol: null,
      unitResolutionStatus: 'not_required',
    };
  }

  if (!normalized) {
    return {
      normalizedUnitToken: null,
      resolvedUnitId: null,
      resolvedUnitSymbol: null,
      unitResolutionStatus: 'unknown',
    };
  }

  // Keep MT / MT. and M / M. ambiguous for human confirmation — never auto-resolve via unit symbol
  if (AMBIGUOUS_UNIT_TOKENS.has(normalized) || AMBIGUOUS_UNIT_TOKENS.has(noDots)) {
    return {
      normalizedUnitToken: normalized,
      resolvedUnitId: null,
      resolvedUnitSymbol: null,
      unitResolutionStatus: 'ambiguous',
    };
  }

  const hit = lookupUnit(normalized, aliasMap, directUnitMap);
  if (hit) {
    return {
      normalizedUnitToken: normalized,
      resolvedUnitId: hit.unit.id,
      resolvedUnitSymbol: hit.unit.symbol,
      unitResolutionStatus: hit.status,
    };
  }

  return {
    normalizedUnitToken: normalized,
    resolvedUnitId: null,
    resolvedUnitSymbol: null,
    unitResolutionStatus: 'unknown',
  };
}

export function normalizeCodeKey(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '');
}

const STOP_WORDS = new Set([
  'supply',
  'supplying',
  'providing',
  'fixing',
  'erection',
  'installation',
  'installing',
  'testing',
  'commissioning',
  'sitc',
  'including',
  'complete',
  'with',
  'and',
  'of',
  'the',
  'for',
  'in',
  'to',
  'as',
  'per',
  'all',
  'necessary',
  'accessories',
  'fittings',
  'required',
  'work',
  'works',
  'proper',
  'completion',
  'etc',
  'type',
  'make',
  'isi',
  'approved',
  'standard',
  'conforming',
  'suitable',
  'rating',
  'dia',
  'nominal',
  'size',
  'sizes',
]);

export function normalizeBoqMatchText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\bg\.?\s*i\.?\b/g, 'gi')
    .replace(/\bm\.?\s*s\.?\b/g, 'ms')
    .replace(/\bc\.?\s*i\.?\b/g, 'ci')
    .replace(/\bs\.?\s*s\.?\b/g, 'ss')
    .replace(/\bp[ae]nd[ae]nt\b/g, 'pendant')
    .replace(/\bbut+erfly\b/g, 'butterfly')
    .replace(/\bdet[ec]+tor+\b/g, 'detector')
    .replace(/\bguage\b/g, 'gauge')
    .replace(/\bdrop+er\b/g, 'dropper')
    .replace(/\b(\d+(?:\.\d+)?)\s*(mm|nb|dia|lpm|hp|bhp|mtr|m|kw|kg|kgs|ltr|ltrs|bar)\b/g, '$1$2')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenizeBoqText(normalizedText: string): Set<string> {
  const tokens = normalizedText.split(/\s+/).filter(Boolean);
  const significant = new Set<string>();
  for (const tok of tokens) {
    if (tok.length <= 1 && !/\d/.test(tok)) continue;
    if (STOP_WORDS.has(tok)) continue;
    significant.add(tok);
  }
  return significant;
}

function buildBigrams(str: string): Map<string, number> {
  const compact = str.replace(/\s+/g, ' ').trim();
  const map = new Map<string, number>();
  if (compact.length < 2) return map;
  for (let i = 0; i < compact.length - 1; i += 1) {
    const bg = compact.slice(i, i + 2);
    map.set(bg, (map.get(bg) ?? 0) + 1);
  }
  return map;
}

function diceBigramsScore(
  aMap: Map<string, number>,
  aTotal: number,
  bMap: Map<string, number>,
  bTotal: number,
): number {
  if (aTotal === 0 || bTotal === 0) return 0;
  let intersection = 0;
  for (const [bg, countA] of aMap.entries()) {
    const countB = bMap.get(bg);
    if (countB) intersection += Math.min(countA, countB);
  }
  return (2 * intersection) / (aTotal + bTotal);
}

// ---------------------------------------------------------------------------
// FIRE-SAFETY STRUCTURED ATTRIBUTE EXTRACTION
// ---------------------------------------------------------------------------
type FireSafetyAttributes = {
  equipmentType: string | null;
  diameterMm: string | null;
  pipeClass: 'B' | 'C' | null;
  extAgent: 'ABC' | 'CO2' | 'FOAM' | 'KTYPE' | 'CLEAN' | null;
  capacityValue: string | null;
  pumpFlowLpm: number | null;
  pumpHeadM: number | null;
  pumpPowerHp: number | null;
};

// Order matters: more specific child types (cable, flex_dropper) precede broader parent keywords (mcp, sprinkler)
const EQUIPMENT_TYPE_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ['cable', /\b\d+(?:\.\d+)?\s*(?:c|core)\b.*\bsq\.?\s*mm\b|\bsq\.?\s*mm\b.*\b(?:wire|cable)\b/i],
  ['cable_tray', /\bcable\s+tray\b/i],
  ['earthing_strip', /\bearthing\s+(?:gi\s+)?strip\b|\bgi\s+(?:earthing\s+)?strip\b/i],
  ['butterfly_valve', /\bbut+erfly\s+valve\b/i],
  ['sluice_valve', /\b(?:sluice|gate)\s+valve\b/i],
  ['nrv', /\b(?:non[\s-]*return\s+valve|nrv)\b/i],
  ['y_strainer', /\by[\s-]*(?:type\s+)?strainer\b/i],
  ['bucket_strainer', /\b(?:bucket|pot)\s*(?:type\s+)?strainer\b/i],
  ['ball_valve', /\bball\s+valve\b/i],
  ['air_valve', /\bair\s+(?:release|purge)\s+valve\b/i],
  ['deluge_valve', /\bdeluge\s+valve\b/i],
  ['alarm_valve', /\b(?:sprinkler\s+|fire\s+)?alarm\s+(?:check\s+)?valve\b/i],
  ['prv', /\bpressure\s+(?:reducing|relief)\s+valve\b/i],
  ['foot_valve', /\bfoot\s+valve\b/i],
  ['gi_pipe', /\bg\.?\s*i\.?\s+(?:class[\s-]*['"]?[bc]['"]?|['"]?[bc]['"]?[\s-]*class)?\s*pipe/i],
  ['ms_pipe', /\bm\.?\s*s\.?\s+(?:class[\s-]*['"]?[bc]['"]?|['"]?[bc]['"]?[\s-]*class)?\s*pipe/i],
  ['hydrant_valve', /\bhydrant\s+(?:landing\s+)?valve\b/i],
  ['rrl_hose', /\brrl\s+(?:fire\s+)?hose\b/i],
  ['branch_pipe', /\bbranch\s+pipe\b/i],
  ['hose_box', /\bhose\s+(?:box|cabinet)\b/i],
  ['hose_reel', /\bhose\s+reel\b/i],
  ['brigade_inlet', /\bfire\s+brigade\s+(?:inlet|connection|drawout)\b/i],
  ['flex_dropper', /\bflexible\s+(?:sprinkler\s+)?drop+er\b/i],
  ['sprinkler', /\b(?:p[ae]nd[ae]nt|upright|side\s*wall|concealed)\b.*\bsprinkler\b|\bsprinkler\s+head\b/i],
  ['extinguisher', /\bfire\s+extinguisher\b|\bextinguisher\b/i],
  ['fire_bucket', /\bfire\s+(?:sand\s+)?bucket\b/i],
  ['pressure_gauge', /\bpressure\s+g[au]{2}ge\b/i],
  ['pressure_switch', /\bpressure\s+switch/i],
  ['flow_switch', /\bflow\s+switch\b/i],
  ['expansion_bellow', /\b(?:expansion\s+(?:joint|bellow)|bellows?)\b/i],
  ['air_vessel', /\bair\s+vessel\b/i],
  ['smoke_detector', /\bsmoke\s+det[ec]+tor/i],
  ['heat_detector', /\bheat\s+det[ec]+tor/i],
  ['multi_detector', /\bmulti[\s-]*(?:sensor|criteria)?\s*det[ec]+tor/i],
  ['mcp', /\bmanual\s+call\s+point\b|\bmcp\b/i],
  ['hooter', /\bhooter|sounder|horn[\s-]*strobe\b/i],
  ['alarm_panel', /\b(?:fire\s+alarm|control)\s+panel\b.*\b(?:zone|loop)\b|\b(?:2|4|6)\s*(?:zone|loop)\b.*\bpanel\b/i],
  ['pump_panel', /\b(?:fire\s+)?pump\s+(?:control\s+)?panel\b|\bvfd\s+(?:pump\s+)?panel\b/i],
  ['jockey_pump', /\bjockey\s+(?:fire\s+|monoblock\s+)?pump\b/i],
  ['diesel_pump', /\bdiesel\s+(?:engine\s+|driven\s+)?(?:fire\s+)?pump\b/i],
  ['electric_pump', /\b(?:electric(?:al)?\s+(?:motor\s+)?driven|main\s+(?:electric|fire))\b.*\bpump\b/i],
  ['wrapping', /\b(?:anti[\s-]*corrosive|wrap+ing\s+coating)\b/i],
  ['painting', /\bpainting\s+on\s+pipe|\benamel\s+paint\b/i],
  ['ms_structure', /\bm\.?\s*s\.?\s+structural\b|\bstructural\s+(?:steel|support)\b/i],
  ['signage', /\b(?:auto[\s-]*glow|photoluminescent|fire\s+safety)\s+signage|\bsignages?\b/i],
  ['water_monitor', /\bwater[\s-]*(?:foam\s+)?monitor\b/i],
  ['bladder_tank', /\bbladder\s+tank\b/i],
];

function extractFireSafetyAttributes(text: string): FireSafetyAttributes {
  // Prefer child segment after "—" when present so parent boilerplate doesn't mask child size/type
  const parts = text.split('—');
  const tail = parts.length > 1 ? parts[parts.length - 1]! : text;

  let equipmentType: string | null = null;
  for (const [name, pat] of EQUIPMENT_TYPE_PATTERNS) {
    if (pat.test(tail)) {
      equipmentType = name;
      break;
    }
  }
  if (!equipmentType) {
    for (const [name, pat] of EQUIPMENT_TYPE_PATTERNS) {
      if (pat.test(text)) {
        equipmentType = name;
        break;
      }
    }
  }

  let diameterMm: string | null = null;
  const diaMatch =
    /\b(\d{2,3})\s*(?:mm|nb)\b/i.exec(tail) ?? /\b(\d{2,3})\s*(?:mm|nb)\b/i.exec(text);
  if (diaMatch) diameterMm = diaMatch[1]!;

  let pipeClass: 'B' | 'C' | null = null;
  const classMatch = /\bclass[\s-]*['"]?([bc])['"]?\b|\b['"]?([bc])['"]?[\s-]*class\b/i.exec(text);
  if (classMatch) {
    const rawCls = (classMatch[1] ?? classMatch[2] ?? '').toUpperCase();
    if (rawCls === 'B' || rawCls === 'C') pipeClass = rawCls;
  }

  let extAgent: FireSafetyAttributes['extAgent'] = null;
  if (equipmentType === 'extinguisher') {
    if (/\bco2\b|\bcarbon\s+dioxide\b/i.test(text)) extAgent = 'CO2';
    else if (/\babc\b|\bmono\s*am+onium\b|\bdry\s+(?:chemical\s+)?powder\b/i.test(text)) extAgent = 'ABC';
    else if (/\bk[\s-]*type\b|\bwet\s+chemical\b/i.test(text)) extAgent = 'KTYPE';
    else if (/\bfoam\b/i.test(text)) extAgent = 'FOAM';
    else if (/\bclean\s+agent\b|\bfe[\s-]*36\b/i.test(text)) extAgent = 'CLEAN';
  }

  let capacityValue: string | null = null;
  if (equipmentType === 'extinguisher') {
    const capMatch = /\b(\d+(?:\.\d+)?)\s*(?:kg|kgs|ltr|ltrs|litres?)\b/i.exec(text);
    if (capMatch) capacityValue = capMatch[1]!;
  }

  let pumpFlowLpm: number | null = null;
  let pumpHeadM: number | null = null;
  let pumpPowerHp: number | null = null;
  if (
    equipmentType === 'electric_pump' ||
    equipmentType === 'diesel_pump' ||
    equipmentType === 'jockey_pump'
  ) {
    const lpmMatch = /(\d+(?:\.\d+)?)\s*lpm\b/i.exec(text);
    const m3Match = /(\d+(?:\.\d+)?)\s*(?:m3\/hr|m3\/h|cmh)\b/i.exec(text);
    if (lpmMatch) pumpFlowLpm = Math.round(Number(lpmMatch[1]));
    else if (m3Match) pumpFlowLpm = Math.round((Number(m3Match[1]) * 1000) / 60);

    const headMatch =
      /(\d+(?:\.\d+)?)\s*(?:m\.?\s*head|mtrs?\.?\s*head|meter\s*head|meterhead|m\s+head|head)\b|head\s*(?:of|:)?\s*(\d+(?:\.\d+)?)\s*m/i.exec(
        text,
      );
    const headRaw = headMatch?.[1] ?? headMatch?.[2];
    if (headRaw) pumpHeadM = Number(headRaw);

    const hpMatch = /(\d+(?:\.\d+)?)\s*(?:bhp|hp)\b/i.exec(text);
    if (hpMatch) pumpPowerHp = Number(hpMatch[1]);
  }

  return {
    equipmentType,
    diameterMm,
    pipeClass,
    extAgent,
    capacityValue,
    pumpFlowLpm,
    pumpHeadM,
    pumpPowerHp,
  };
}

type IndexedMasterItem = {
  item: MatchingMasterItem;
  codeNorm: string;
  searchNorm: string;
  tokens: Set<string>;
  numericTokens: Set<string>;
  bigrams: Map<string, number>;
  bigramTotal: number;
  attrs: FireSafetyAttributes;
};

const FUZZY_MATCH_THRESHOLD = 0.5;
const CANDIDATE_MIN_SCORE = 0.2;

export function buildMatchingIndex(
  masterItems: MatchingMasterItem[],
  companyUnits: MatchingCompanyUnit[],
  aliases: MatchingUnitAlias[],
) {
  const unitById = new Map<string, MatchingCompanyUnit>(companyUnits.map((u) => [u.id, u]));
  const aliasMap = new Map<string, MatchingCompanyUnit>();
  for (const alias of aliases) {
    const unit = unitById.get(alias.unitId);
    if (unit) aliasMap.set(alias.aliasNormalized.trim().toLowerCase(), unit);
  }

  const directUnitMap = new Map<string, MatchingCompanyUnit>();
  for (const unit of companyUnits) {
    const candidates = [
      unit.code.trim().toLowerCase(),
      unit.symbol.trim().toLowerCase(),
      unit.nameNormalized.trim().toLowerCase(),
    ];
    for (const key of candidates) {
      if (!key || AMBIGUOUS_UNIT_TOKENS.has(key)) continue;
      if (!directUnitMap.has(key)) directUnitMap.set(key, unit);
    }
  }

  const codeMap = new Map<string, IndexedMasterItem>();
  const indexedItems: IndexedMasterItem[] = masterItems.map((item) => {
    const combinedText = [item.code, item.name, item.specification ?? '', item.categoryName].join(' ');
    const searchNorm = normalizeBoqMatchText(combinedText);
    const tokens = tokenizeBoqText(searchNorm);
    const numericTokens = new Set([...tokens].filter((t) => /\d/.test(t)));
    const bigrams = buildBigrams(normalizeBoqMatchText(`${item.name} ${item.specification ?? ''}`));
    let bigramTotal = 0;
    for (const c of bigrams.values()) bigramTotal += c;

    const indexed: IndexedMasterItem = {
      item,
      codeNorm: normalizeCodeKey(item.code),
      searchNorm,
      tokens,
      numericTokens,
      bigrams,
      bigramTotal,
      attrs: extractFireSafetyAttributes(`${item.name} ${item.specification ?? ''} ${item.categoryName}`),
    };
    if (indexed.codeNorm) codeMap.set(indexed.codeNorm, indexed);
    return indexed;
  });

  return { unitById, aliasMap, directUnitMap, codeMap, indexedItems };
}

function scoreMasterCandidates(
  description: string,
  resolvedUnitId: string | null,
  indexedItems: IndexedMasterItem[],
): BoqImportCandidate[] {
  const norm = normalizeBoqMatchText(description);
  const queryTokens = tokenizeBoqText(norm);
  if (queryTokens.size === 0 && !norm) return [];

  const queryAttrs = extractFireSafetyAttributes(description);
  const queryNumeric = new Set([...queryTokens].filter((t) => /\d/.test(t)));
  const queryBigrams = buildBigrams(norm);
  let queryBigramTotal = 0;
  for (const c of queryBigrams.values()) queryBigramTotal += c;

  const scored: BoqImportCandidate[] = [];

  for (const entry of indexedItems) {
    // Hard filter/penalty when both query and candidate have clear equipment types that disagree
    const bothHaveType = Boolean(queryAttrs.equipmentType && entry.attrs.equipmentType);
    const typeMatches = bothHaveType && queryAttrs.equipmentType === entry.attrs.equipmentType;
    if (bothHaveType && !typeMatches) continue;

    let tokenMatches = 0;
    for (const tok of queryTokens) {
      if (entry.tokens.has(tok)) tokenMatches += 1;
    }
    if (tokenMatches === 0 && !typeMatches && queryTokens.size > 0) continue;

    // Use min(queryTokens.size, entry.tokens.size) in recall denominator so 600-char tender prose doesn't crush concise master SKU names
    const effectiveDenom = Math.max(1, Math.min(queryTokens.size, Math.max(entry.tokens.size, 6)));
    const tokenOverlap = Math.min(1, tokenMatches / effectiveDenom);
    const unionCount = queryTokens.size + entry.tokens.size - tokenMatches;
    const jaccard = unionCount > 0 ? tokenMatches / unionCount : 0;
    const dice = diceBigramsScore(queryBigrams, queryBigramTotal, entry.bigrams, entry.bigramTotal);

    let numericScore = 0;
    if (queryNumeric.size > 0) {
      let numHits = 0;
      for (const n of queryNumeric) {
        if (entry.numericTokens.has(n)) numHits += 1;
      }
      numericScore = numHits / queryNumeric.size;
    } else {
      numericScore = tokenOverlap;
    }

    // Structured fire-safety attribute boost & mismatch penalty
    let attrBoost = 0;
    let attrPenalty = 0;

    if (typeMatches) {
      attrBoost += 0.28;
    }

    if (queryAttrs.diameterMm && entry.attrs.diameterMm) {
      if (queryAttrs.diameterMm === entry.attrs.diameterMm) attrBoost += 0.22;
      else attrPenalty += 0.45;
    }

    if (queryAttrs.pipeClass && entry.attrs.pipeClass) {
      if (queryAttrs.pipeClass === entry.attrs.pipeClass) attrBoost += 0.14;
      else attrPenalty += 0.35;
    }

    if (queryAttrs.extAgent && entry.attrs.extAgent) {
      if (queryAttrs.extAgent === entry.attrs.extAgent) attrBoost += 0.18;
      else attrPenalty += 0.4;
    }

    if (queryAttrs.capacityValue && entry.attrs.capacityValue) {
      if (queryAttrs.capacityValue === entry.attrs.capacityValue) attrBoost += 0.16;
      else attrPenalty += 0.35;
    }

    if (queryAttrs.pumpFlowLpm !== null && entry.attrs.pumpFlowLpm !== null) {
      if (Math.abs(queryAttrs.pumpFlowLpm - entry.attrs.pumpFlowLpm) <= 25) attrBoost += 0.18;
      else attrPenalty += 0.25;
    }
    if (queryAttrs.pumpHeadM !== null && entry.attrs.pumpHeadM !== null) {
      if (queryAttrs.pumpHeadM === entry.attrs.pumpHeadM) attrBoost += 0.14;
      else attrPenalty += 0.2;
    }
    if (queryAttrs.pumpPowerHp !== null && entry.attrs.pumpPowerHp !== null) {
      if (queryAttrs.pumpPowerHp === entry.attrs.pumpPowerHp) attrBoost += 0.18;
      else attrPenalty += 0.25;
    }

    const unitBonus = resolvedUnitId && entry.item.unitId === resolvedUnitId ? 0.04 : 0;
    const rawScore =
      0.34 * tokenOverlap +
      0.16 * jaccard +
      0.14 * dice +
      0.12 * numericScore +
      attrBoost +
      unitBonus -
      attrPenalty;

    const combined = Math.max(0, Math.min(0.99, Number(rawScore.toFixed(4))));

    if (combined >= CANDIDATE_MIN_SCORE) {
      scored.push({
        itemId: entry.item.id,
        itemCode: entry.item.code,
        itemName: entry.item.name,
        specification: entry.item.specification,
        unitId: entry.item.unitId,
        unitSymbol: entry.item.unitSymbol,
        categoryId: entry.item.categoryId,
        categoryName: entry.item.categoryName,
        score: combined,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.itemCode.localeCompare(b.itemCode));
  return scored.slice(0, 3);
}

export function evaluateBoqImportRows(params: {
  extractedRows: WorkerExtractedRow[];
  totalRawRows: number;
  headerRowIndex: number;
  masterItems: MatchingMasterItem[];
  companyUnits: MatchingCompanyUnit[];
  aliases: MatchingUnitAlias[];
}): { rows: BoqImportParsedRow[]; summary: BoqImportParseSummary } {
  const index = buildMatchingIndex(params.masterItems, params.companyUnits, params.aliases);

  let sectionCount = 0;
  let lineItemCount = 0;
  let rateOnlyCount = 0;
  let exactMatchCount = 0;
  let fuzzyMatchCount = 0;
  let unmatchedCount = 0;
  let unknownUnitCount = 0;
  let ambiguousUnitCount = 0;

  const evaluatedRows: BoqImportParsedRow[] = params.extractedRows.map((row) => {
    if (row.rowKind === 'section_header') {
      sectionCount += 1;
      return {
        sourceRowIndex: row.sourceRowIndex,
        rowKind: 'section_header',
        tenderSectionPath: row.tenderSectionPath,
        tenderItemCode: null,
        tenderDescription: row.tenderDescription,
        rawUnit: null,
        normalizedUnitToken: null,
        rawQuantity: null,
        quantity: '0.0000',
        isRateOnly: false,
        notes: null,
        resolvedUnitId: null,
        resolvedUnitSymbol: null,
        unitResolutionStatus: 'not_required',
        matchedVia: null,
        matchTier: 'section_header',
        matchedItemId: null,
        matchedItemCode: null,
        matchedItemName: null,
        matchedSpecification: null,
        fuzzyScore: null,
        candidates: [],
      };
    }

    lineItemCount += 1;
    if (row.isRateOnly) rateOnlyCount += 1;

    const unitRes = resolveUnitToken(
      row.rawUnit,
      row.isRateOnly,
      index.aliasMap,
      index.directUnitMap,
    );
    if (unitRes.unitResolutionStatus === 'unknown') unknownUnitCount += 1;
    if (unitRes.unitResolutionStatus === 'ambiguous') ambiguousUnitCount += 1;

    // Tier 1: Exact code lookup against active master catalog
    const codeKey = row.tenderItemCode ? normalizeCodeKey(row.tenderItemCode) : '';
    const exactMatch = codeKey ? index.codeMap.get(codeKey) : undefined;
    if (exactMatch) {
      exactMatchCount += 1;
      const candidate: BoqImportCandidate = {
        itemId: exactMatch.item.id,
        itemCode: exactMatch.item.code,
        itemName: exactMatch.item.name,
        specification: exactMatch.item.specification,
        unitId: exactMatch.item.unitId,
        unitSymbol: exactMatch.item.unitSymbol,
        categoryId: exactMatch.item.categoryId,
        categoryName: exactMatch.item.categoryName,
        score: 1,
      };
      return {
        sourceRowIndex: row.sourceRowIndex,
        rowKind: 'line_item',
        tenderSectionPath: row.tenderSectionPath,
        tenderItemCode: row.tenderItemCode,
        tenderDescription: row.tenderDescription,
        rawUnit: row.rawUnit,
        normalizedUnitToken: unitRes.normalizedUnitToken,
        rawQuantity: row.rawQuantity,
        quantity: row.quantity,
        isRateOnly: row.isRateOnly,
        notes: row.notes,
        resolvedUnitId: unitRes.resolvedUnitId ?? exactMatch.item.unitId,
        resolvedUnitSymbol: unitRes.resolvedUnitSymbol ?? exactMatch.item.unitSymbol,
        unitResolutionStatus:
          unitRes.resolvedUnitId || row.isRateOnly ? unitRes.unitResolutionStatus : 'matched',
        matchedVia: 'exact_code',
        matchTier: 'exact_code',
        matchedItemId: exactMatch.item.id,
        matchedItemCode: exactMatch.item.code,
        matchedItemName: exactMatch.item.name,
        matchedSpecification: exactMatch.item.specification,
        fuzzyScore: 1,
        candidates: [candidate],
      };
    }

    // Tier 2 & 3: Attribute-aware fuzzy candidates vs Unmatched
    const candidates = scoreMasterCandidates(
      row.tenderDescription,
      unitRes.resolvedUnitId,
      index.indexedItems,
    );
    const best = candidates[0];
    if (best && best.score >= FUZZY_MATCH_THRESHOLD) {
      fuzzyMatchCount += 1;
      return {
        sourceRowIndex: row.sourceRowIndex,
        rowKind: 'line_item',
        tenderSectionPath: row.tenderSectionPath,
        tenderItemCode: row.tenderItemCode,
        tenderDescription: row.tenderDescription,
        rawUnit: row.rawUnit,
        normalizedUnitToken: unitRes.normalizedUnitToken,
        rawQuantity: row.rawQuantity,
        quantity: row.quantity,
        isRateOnly: row.isRateOnly,
        notes: row.notes,
        resolvedUnitId: unitRes.resolvedUnitId,
        resolvedUnitSymbol: unitRes.resolvedUnitSymbol,
        unitResolutionStatus: unitRes.unitResolutionStatus,
        matchedVia: 'fuzzy',
        matchTier: 'fuzzy',
        matchedItemId: best.itemId,
        matchedItemCode: best.itemCode,
        matchedItemName: best.itemName,
        matchedSpecification: best.specification,
        fuzzyScore: best.score,
        candidates,
      };
    }

    unmatchedCount += 1;
    return {
      sourceRowIndex: row.sourceRowIndex,
      rowKind: 'line_item',
      tenderSectionPath: row.tenderSectionPath,
      tenderItemCode: row.tenderItemCode,
      tenderDescription: row.tenderDescription,
      rawUnit: row.rawUnit,
      normalizedUnitToken: unitRes.normalizedUnitToken,
      rawQuantity: row.rawQuantity,
      quantity: row.quantity,
      isRateOnly: row.isRateOnly,
      notes: row.notes,
      resolvedUnitId: unitRes.resolvedUnitId,
      resolvedUnitSymbol: unitRes.resolvedUnitSymbol,
      unitResolutionStatus: unitRes.unitResolutionStatus,
      matchedVia: null,
      matchTier: 'unmatched',
      matchedItemId: null,
      matchedItemCode: null,
      matchedItemName: null,
      matchedSpecification: null,
      fuzzyScore: best?.score ?? null,
      candidates,
    };
  });

  return {
    rows: evaluatedRows,
    summary: {
      totalRawRows: params.totalRawRows,
      headerRowIndex: params.headerRowIndex,
      sectionCount,
      lineItemCount,
      rateOnlyCount,
      exactMatchCount,
      fuzzyMatchCount,
      unmatchedCount,
      unknownUnitCount,
      ambiguousUnitCount,
    },
  };
}
