import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { handleOutboxJob, PermanentJobError, type ClaimedJob } from './outboxWorker.js';

const job: ClaimedJob = {
  id: '00000000-0000-4000-8000-000000000001', companyId: 'company-id', type: 'identity.password_reset_requested',
  payloadVersion: 1,
  payload: {
    userId: '00000000-0000-4000-8000-000000000002',
    email: 'employee@example.test',
    token: 'a'.repeat(48),
  },
  attempts: 1,
  maxAttempts: 5,
};

const temporaryDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(async (directory) => {
    await rm(directory, { recursive: true, force: true });
  }));
});

describe('outbox handlers', () => {
  it('accepts a valid in-app CRM reminder occurrence without claiming external delivery', async () => {
    await expect(handleOutboxJob({
      ...job,
      type: 'crm.reminder_due',
      payload: { occurrenceId: '00000000-0000-4000-8000-000000000099' },
    })).resolves.toBeUndefined();
  });

  it('accepts a versioned design deadline payload for local notification materialization', async () => {
    await expect(handleOutboxJob({
      ...job,
      type: 'engineering.design_deadline',
      payload: { jobId: '00000000-0000-4000-8000-000000000098', dueAt: '2026-10-23T17:30:00+05:30' },
    })).resolves.toBeUndefined();
    await expect(handleOutboxJob({ ...job, type: 'engineering.design_deadline', payload: { jobId: 'invalid' } })).rejects.toThrow();
  });

  it('validates inventory.low_stock_alert payloads with and without brandOfferingId', async () => {
    await expect(handleOutboxJob({
      ...job,
      type: 'inventory.low_stock_alert',
      payload: {
        warehouseId: '00000000-0000-4000-8000-000000000010',
        itemId: '00000000-0000-4000-8000-000000000020',
        brandOfferingId: '00000000-0000-4000-8000-000000000030',
        effectiveStock: '4.0000',
        minStock: '10.0000',
        maxStock: '25.0000',
      },
    })).resolves.toBeUndefined();

    await expect(handleOutboxJob({
      ...job,
      type: 'inventory.low_stock_alert',
      payload: {
        warehouseId: '00000000-0000-4000-8000-000000000010',
        itemId: '00000000-0000-4000-8000-000000000020',
        brandOfferingId: null,
        effectiveStock: '0.0000',
        minStock: '5.0000',
        maxStock: '20.0000',
      },
    })).resolves.toBeUndefined();

    await expect(handleOutboxJob({
      ...job,
      type: 'inventory.low_stock_alert',
      payload: {
        warehouseId: 'not-a-uuid',
        itemId: '00000000-0000-4000-8000-000000000020',
      },
    })).rejects.toThrow();
  });

  it('does not claim password reset delivery when email is unconfigured', async () => {
    await expect(handleOutboxJob(job, { mailDeliveryMode: 'disabled' })).rejects.toEqual(expect.objectContaining({
      message: expect.stringContaining('not configured'),
    }));
    await expect(handleOutboxJob(job, { mailDeliveryMode: 'disabled' })).rejects.toBeInstanceOf(PermanentJobError);
  });

  it('captures reset instructions in the private local test mailbox', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'fire-safety-mailbox-'));
    temporaryDirectories.push(directory);
    await handleOutboxJob(job, {
      mailDeliveryMode: 'local-file',
      localMailboxRoot: directory,
      appOrigin: 'http://localhost:5173',
    });
    const message = JSON.parse(await readFile(join(directory, `${job.id}.json`), 'utf8')) as {
      localOnly: boolean; to: string; text: string;
    };
    expect(message).toMatchObject({ localOnly: true, to: 'employee@example.test' });
    expect(message.text).toContain('http://localhost:5173/reset-password?token=');
    await expect(handleOutboxJob(job, {
      mailDeliveryMode: 'local-file',
      localMailboxRoot: directory,
      appOrigin: 'http://localhost:5173',
    })).resolves.toBeUndefined();
  });

  it('uses a stable message ID and requires SMTP acceptance for the intended recipient', async () => {
    const sent: Array<{ to: string; from: string; messageId: string; text: string }> = [];
    await handleOutboxJob(job, {
      mailDeliveryMode: 'smtp',
      smtpFrom: 'notifications@example.test',
      appOrigin: 'https://erp.example.test',
      smtpSend: async (message) => {
        sent.push(message);
        return { accepted: [message.to], rejected: [] };
      },
    });
    expect(sent).toEqual([expect.objectContaining({
      to: 'employee@example.test',
      from: 'notifications@example.test',
      messageId: `<outbox-${job.id}@example.test>`,
      text: expect.stringContaining('https://erp.example.test/reset-password?token='),
    })]);

    await expect(handleOutboxJob({
      ...job,
      type: 'hr.payslip.generate_batch',
      payload: { payrollRunId: '00000000-0000-4000-8000-000000000055' },
    })).resolves.toBeUndefined();
    await expect(handleOutboxJob({
      ...job,
      type: 'hr.payslip.generate_batch',
      payload: { payrollRunId: 'invalid' },
    })).rejects.toThrow();

    await expect(handleOutboxJob(job, {
      mailDeliveryMode: 'smtp',
      smtpFrom: 'notifications@example.test',
      smtpSend: async (message) => ({ accepted: [], rejected: [message.to] }),
    })).rejects.toThrow('did not accept');
  });
});
