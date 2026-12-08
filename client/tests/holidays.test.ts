import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError, type AxiosAdapter, type AxiosResponse } from 'axios';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  adminHolidaysQuery,
  createHoliday,
  seedDefaultHolidays,
  updateHoliday,
  type HolidaysListResponse,
} from '@/api/admin';
import { apiClient, getApiErrorMessage, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from '@/api/client';
import {
  HolidaysPage,
  formatHolidayDisplayDate,
  formatWorkWeekSummary,
  getDefaultHolidayYear,
  holidayFormSchema,
  isValidIsoHolidayDate,
} from '@/features/admin/HolidaysPage';

describe('Company Holiday Calendar UI & API helpers', () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it('validates holiday dates, form schema rules, and IST display formatters', () => {
    expect(isValidIsoHolidayDate('2027-01-26')).toBe(true);
    expect(isValidIsoHolidayDate('2027-02-30')).toBe(false);
    expect(isValidIsoHolidayDate('not-a-date')).toBe(false);

    expect(formatHolidayDisplayDate('2027-01-26')).toBe('Tue, 26 Jan 2027');
    expect(formatWorkWeekSummary(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])).toBe('Mon – Fri');
    expect(formatWorkWeekSummary(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])).toBe('Mon – Sat');
    expect(getDefaultHolidayYear(new Date('2026-12-07T10:00:00+05:30'))).toBe('2027');
    expect(getDefaultHolidayYear(new Date('2028-02-01T10:00:00+05:30'))).toBe('2028');

    const ok = holidayFormSchema.safeParse({
      holidayDate: '2027-10-29',
      name: 'Diwali (Deepavali)',
      holidayType: 'national',
      notes: 'Main office closed',
    });
    expect(ok.success).toBe(true);

    const badShortName = holidayFormSchema.safeParse({
      holidayDate: '2027-10-29',
      name: 'X',
      holidayType: 'company',
    });
    expect(badShortName.success).toBe(false);

    const badDate = holidayFormSchema.safeParse({
      holidayDate: '2027-02-29',
      name: 'Invalid Leap Day',
      holidayType: 'company',
    });
    expect(badDate.success).toBe(false);
  });

  it('calls holiday endpoints with year filter, CSRF token, optimistic rowVersion, and seed-defaults', async () => {
    setRuntimeCsrfCookieName('fs_csrf');
    const calls: Array<{ method?: string; url?: string; params?: Record<string, unknown>; data?: unknown }> = [];

    apiClient.defaults.adapter = (async (config) => {
      const parsedData = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
      calls.push({
        method: config.method?.toUpperCase(),
        url: config.url,
        params: config.params as Record<string, unknown>,
        data: parsedData,
      });

      if (config.method === 'get' && config.url === '/admin/holidays') {
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: {
            data: {
              items: [
                {
                  id: 'hol-1',
                  companyId: 'co-1',
                  holidayDate: '2027-01-26',
                  name: 'Republic Day',
                  holidayType: 'national',
                  isActive: true,
                  notes: null,
                  rowVersion: 1,
                  createdByUserId: 'u-1',
                  updatedByUserId: 'u-1',
                  createdAt: '2026-12-07T00:00:00.000Z',
                  updatedAt: '2026-12-07T00:00:00.000Z',
                },
              ],
              availableYears: [2026, 2027],
              workWeekDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
            },
            requestId: 'req-hol-list',
          },
        } as AxiosResponse;
      }

      if (config.url === '/admin/holidays/seed-defaults') {
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: {
            data: { insertedCount: 17, skippedCount: 0 },
            requestId: 'req-hol-seed',
          },
        } as AxiosResponse;
      }

      return {
        status: config.method === 'post' ? 201 : 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          data: {
            holiday: {
              id: 'hol-2',
              companyId: 'co-1',
              holidayDate: '2027-06-15',
              name: parsedData.name ?? 'Foundation Day',
              holidayType: parsedData.holidayType ?? 'company',
              isActive: parsedData.isActive ?? true,
              notes: parsedData.notes ?? null,
              rowVersion: config.method === 'patch' ? 2 : 1,
              createdByUserId: 'u-1',
              updatedByUserId: 'u-1',
              createdAt: '2026-12-07T00:00:00.000Z',
              updatedAt: '2026-12-07T00:00:00.000Z',
            },
          },
          requestId: 'req-hol-mut',
        },
      } as AxiosResponse;
    }) as AxiosAdapter;

    const listRes = await adminHolidaysQuery(2027, false).queryFn!({} as never);
    expect(listRes.items).toHaveLength(1);
    expect(listRes.items[0]?.name).toBe('Republic Day');

    const created = await createHoliday({
      holidayDate: '2027-06-15',
      name: 'Foundation Day',
      holidayType: 'company',
      notes: 'Annual event',
    });
    expect(created.rowVersion).toBe(1);

    const toggled = await updateHoliday('hol-2', {
      expectedVersion: 1,
      isActive: false,
    });
    expect(toggled.rowVersion).toBe(2);
    expect(toggled.isActive).toBe(false);

    const seeded = await seedDefaultHolidays(2027);
    expect(seeded).toEqual({ insertedCount: 17, skippedCount: 0 });

    expect(calls).toEqual([
      { method: 'GET', url: '/admin/holidays', params: { includeInactive: false, year: 2027 }, data: undefined },
      {
        method: 'POST',
        url: '/admin/holidays',
        params: undefined,
        data: {
          holidayDate: '2027-06-15',
          name: 'Foundation Day',
          holidayType: 'company',
          notes: 'Annual event',
        },
      },
      {
        method: 'PATCH',
        url: '/admin/holidays/hol-2',
        params: undefined,
        data: { expectedVersion: 1, isActive: false },
      },
      {
        method: 'POST',
        url: '/admin/holidays/seed-defaults',
        params: undefined,
        data: { year: 2027 },
      },
    ]);

    const dupErr = new AxiosError(
      'Conflict',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        status: 409,
        statusText: 'Conflict',
        headers: {},
        config: {} as never,
        data: {
          error: {
            code: 'HOLIDAY_DATE_EXISTS',
            message: 'A holiday already exists on 2027-06-15.',
          },
        },
      } as AxiosResponse,
    );
    expect(getApiErrorMessage(dupErr)).toBe('A holiday already exists on 2027-06-15.');
  });

  it('renders HolidaysPage with configured working days, active/inactive badges, and holiday types', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const cachedData: HolidaysListResponse = {
      availableYears: [2026, 2027],
      workWeekDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      items: [
        {
          id: 'h-1',
          companyId: 'co-1',
          holidayDate: '2027-01-26',
          name: 'Republic Day',
          holidayType: 'national',
          isActive: true,
          notes: 'Public national holiday',
          rowVersion: 1,
          createdByUserId: null,
          updatedByUserId: null,
          createdAt: '2026-12-07T00:00:00.000Z',
          updatedAt: '2026-12-07T00:00:00.000Z',
        },
        {
          id: 'h-2',
          companyId: 'co-1',
          holidayDate: '2027-05-01',
          name: 'Gujarat Day / Labour Day',
          holidayType: 'regional',
          isActive: false,
          notes: null,
          rowVersion: 2,
          createdByUserId: null,
          updatedByUserId: null,
          createdAt: '2026-12-07T00:00:00.000Z',
          updatedAt: '2026-12-07T00:00:00.000Z',
        },
      ],
    };
    queryClient.setQueryData(adminHolidaysQuery(2027, true).queryKey, cachedData);

    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(HolidaysPage),
      ),
    );

    expect(html).toContain('Company Holiday Calendar');
    expect(html).toContain('Mon – Fri');
    expect(html).toContain('Tue, 26 Jan 2027');
    expect(html).toContain('Republic Day');
    expect(html).toContain('National');
    expect(html).toContain('Active');
    expect(html).toContain('Gujarat Day / Labour Day');
    expect(html).toContain('Regional');
    expect(html).toContain('Inactive');
    expect(html).toContain('Load Standard Holidays (2027)');
    expect(html).toContain('+ Add Holiday');
  });
});
