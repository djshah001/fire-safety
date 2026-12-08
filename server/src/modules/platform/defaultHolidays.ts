import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import { companyHolidays } from '../../infrastructure/database/schema/platform.js';

export type HolidayType = 'national' | 'regional' | 'company';

export type DefaultHolidaySeed = {
  holidayDate: string;
  name: string;
  holidayType: HolidayType;
};

export const DEFAULT_HOLIDAY_YEARS = [2026, 2027] as const;

export const DEFAULT_INDIAN_HOLIDAYS: readonly DefaultHolidaySeed[] = [
  { holidayDate: '2026-12-25', name: 'Christmas Day', holidayType: 'national' },
  { holidayDate: '2027-01-01', name: "New Year's Day", holidayType: 'company' },
  { holidayDate: '2027-01-14', name: 'Makar Sankranti (Uttarayan)', holidayType: 'regional' },
  { holidayDate: '2027-01-26', name: 'Republic Day', holidayType: 'national' },
  { holidayDate: '2027-03-06', name: 'Maha Shivaratri', holidayType: 'regional' },
  { holidayDate: '2027-03-10', name: 'Id-ul-Fitr', holidayType: 'national' },
  { holidayDate: '2027-03-23', name: 'Holi / Dhuleti', holidayType: 'regional' },
  { holidayDate: '2027-03-26', name: 'Good Friday', holidayType: 'national' },
  { holidayDate: '2027-05-01', name: 'Gujarat Day / Labour Day', holidayType: 'regional' },
  { holidayDate: '2027-08-15', name: 'Independence Day', holidayType: 'national' },
  { holidayDate: '2027-08-17', name: 'Raksha Bandhan', holidayType: 'regional' },
  { holidayDate: '2027-08-25', name: 'Janmashtami', holidayType: 'regional' },
  { holidayDate: '2027-10-02', name: 'Mahatma Gandhi Jayanti', holidayType: 'national' },
  { holidayDate: '2027-10-09', name: 'Dussehra (Vijaya Dashami)', holidayType: 'national' },
  { holidayDate: '2027-10-29', name: 'Diwali (Deepavali)', holidayType: 'national' },
  { holidayDate: '2027-10-30', name: 'Gujarati New Year (Bestu Varas)', holidayType: 'regional' },
  { holidayDate: '2027-10-31', name: 'Bhai Dooj (Bhai Beej)', holidayType: 'regional' },
  { holidayDate: '2027-12-25', name: 'Christmas Day', holidayType: 'national' },
] as const;

/**
 * Idempotently inserts standard Indian/Gujarat holiday seeds for a company without
 * overwriting or reactivating customized or previously toggled dates.
 */
export async function seedDefaultCompanyHolidaysInTx(
  executor: DatabaseExecutor,
  params: {
    companyId: string;
    actorUserId?: string | null;
    year?: number;
  },
): Promise<{ insertedCount: number; skippedCount: number }> {
  const candidates =
    params.year !== undefined
      ? DEFAULT_INDIAN_HOLIDAYS.filter((h) => h.holidayDate.startsWith(`${params.year}-`))
      : [...DEFAULT_INDIAN_HOLIDAYS];

  if (candidates.length === 0) {
    return { insertedCount: 0, skippedCount: 0 };
  }

  const inserted = await executor
    .insert(companyHolidays)
    .values(
      candidates.map((h) => ({
        companyId: params.companyId,
        holidayDate: h.holidayDate,
        name: h.name,
        holidayType: h.holidayType,
        isActive: true,
        createdByUserId: params.actorUserId ?? null,
        updatedByUserId: params.actorUserId ?? null,
      })),
    )
    .onConflictDoNothing({
      target: [companyHolidays.companyId, companyHolidays.holidayDate],
    })
    .returning({ id: companyHolidays.id });

  return {
    insertedCount: inserted.length,
    skippedCount: candidates.length - inserted.length,
  };
}
