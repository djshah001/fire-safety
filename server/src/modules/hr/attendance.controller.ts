import type { Request, Response } from 'express';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { sendPrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import { getPrincipal } from '../auth/auth.types.js';
import {
  attendanceDayParamsSchema,
  attendancePunchParamsSchema,
  cancelRegularizationBodySchema,
  createRegularizationBodySchema,
  dayOverrideBodySchema,
  decideRegularizationBodySchema,
  fieldPunchBodySchema,
  lockMonthBodySchema,
  manualPunchBodySchema,
  musterQuerySchema,
  recalculateMonthBodySchema,
  regularizationIdParamsSchema,
  regularizationListQuerySchema,
  unlockMonthBodySchema,
  yearMonthQuerySchema,
  yearQuerySchema,
} from './attendance.schemas.js';
import { attendanceService } from './attendance.service.js';

export const attendanceController = {
  async getMeToday(request: Request, response: Response) {
    const result = await attendanceService.getMeToday(getPrincipal(request));
    sendData(request, response, result);
  },

  async getMeMonthly(request: Request, response: Response) {
    const query = yearMonthQuerySchema.parse(request.query);
    const result = await attendanceService.getMeMonthly(
      getPrincipal(request),
      query.year,
      query.month,
    );
    sendData(request, response, result);
  },

  async fieldPunch(request: Request, response: Response) {
    const input = fieldPunchBodySchema.parse(request.body ?? {});
    const idempotencyKey = request.get('Idempotency-Key') ?? undefined;
    const result = await attendanceService.recordFieldPunch(
      getPrincipal(request),
      input,
      request.file,
      idempotencyKey,
      getRequestId(request),
    );
    sendData(request, response, result.body, result.status);
  },

  async recordManualPunch(request: Request, response: Response) {
    const input = manualPunchBodySchema.parse(request.body);
    const result = await attendanceService.recordManualPunch(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, result, 201);
  },

  async downloadPunchPhoto(request: Request, response: Response) {
    const { punchId } = attendancePunchParamsSchema.parse(request.params);
    const inline = request.query.inline === '1' || request.query.inline === 'true';
    const file = await attendanceService.getPunchPhotoForDownload(
      getPrincipal(request),
      punchId,
      inline,
      getRequestId(request),
    );
    await sendPrivateFile(request, response, {
      storageName: file.storageName,
      inline,
      originalName: file.originalName,
      mimeType: file.mimeType,
    });
  },

  async getMuster(request: Request, response: Response) {
    const query = musterQuerySchema.parse(request.query);
    const result = await attendanceService.getMuster(getPrincipal(request), query);
    sendData(request, response, result);
  },

  async getEmployeeDayDetail(request: Request, response: Response) {
    const { employeeId, date } = attendanceDayParamsSchema.parse(request.params);
    const result = await attendanceService.getEmployeeDayDetail(
      getPrincipal(request),
      employeeId,
      date,
    );
    sendData(request, response, result);
  },

  async overrideEmployeeDay(request: Request, response: Response) {
    const { employeeId, date } = attendanceDayParamsSchema.parse(request.params);
    const input = dayOverrideBodySchema.parse(request.body);
    const dailyAttendance = await attendanceService.overrideEmployeeDay(
      getPrincipal(request),
      employeeId,
      date,
      input,
      getRequestId(request),
    );
    sendData(request, response, { dailyAttendance });
  },

  async recalculateMonth(request: Request, response: Response) {
    const input = recalculateMonthBodySchema.parse(request.body);
    const result = await attendanceService.recalculateMonth(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, result);
  },

  async listMonthLocks(request: Request, response: Response) {
    const { year } = yearQuerySchema.parse(request.query);
    const items = await attendanceService.listMonthLocks(getPrincipal(request), year);
    sendData(request, response, { items });
  },

  async lockMonth(request: Request, response: Response) {
    const { year, month } = lockMonthBodySchema.parse(request.body);
    const lock = await attendanceService.lockMonth(
      getPrincipal(request),
      year,
      month,
      getRequestId(request),
    );
    sendData(request, response, { lock });
  },

  async unlockMonth(request: Request, response: Response) {
    const { year, month, reason } = unlockMonthBodySchema.parse(request.body);
    const lock = await attendanceService.unlockMonth(
      getPrincipal(request),
      year,
      month,
      reason,
      getRequestId(request),
    );
    sendData(request, response, { lock });
  },

  async listRegularizations(request: Request, response: Response) {
    const query = regularizationListQuerySchema.parse(request.query);
    const result = await attendanceService.listRegularizations(getPrincipal(request), query);
    sendData(request, response, result);
  },

  async createRegularization(request: Request, response: Response) {
    const input = createRegularizationBodySchema.parse(request.body);
    const regularization = await attendanceService.createRegularization(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, { regularization }, 201);
  },

  async decideRegularization(request: Request, response: Response) {
    const { id } = regularizationIdParamsSchema.parse(request.params);
    const input = decideRegularizationBodySchema.parse(request.body);
    const regularization = await attendanceService.decideRegularization(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { regularization });
  },

  async cancelRegularization(request: Request, response: Response) {
    const { id } = regularizationIdParamsSchema.parse(request.params);
    const { expectedVersion } = cancelRegularizationBodySchema.parse(request.body);
    const regularization = await attendanceService.cancelRegularization(
      getPrincipal(request),
      id,
      expectedVersion,
      getRequestId(request),
    );
    sendData(request, response, { regularization });
  },
};
