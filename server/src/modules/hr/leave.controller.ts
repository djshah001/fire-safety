import type { Request, Response } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { sendPrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import { getPrincipal } from '../auth/auth.types.js';
import {
  leaveBalanceIdParamsSchema,
  leaveRequestIdParamsSchema,
  leaveTypeIdParamsSchema,
  myBalancesQuerySchema,
} from './leave.schemas.js';
import { leaveService } from './leave.service.js';

export const leaveController = {
  async listLeaveTypes(request: Request, response: Response) {
    const result = await leaveService.listLeaveTypes(getPrincipal(request), request.query);
    sendData(request, response, result);
  },

  async createLeaveType(request: Request, response: Response) {
    const created = await leaveService.createLeaveType(
      getPrincipal(request),
      request.body,
      getRequestId(request),
    );
    sendData(request, response, { leaveType: created }, 201);
  },

  async updateLeaveType(request: Request, response: Response) {
    const { id } = leaveTypeIdParamsSchema.parse(request.params);
    const updated = await leaveService.updateLeaveType(
      getPrincipal(request),
      id,
      request.body,
      getRequestId(request),
    );
    sendData(request, response, { leaveType: updated });
  },

  async toggleLeaveTypeActive(request: Request, response: Response) {
    const { id } = leaveTypeIdParamsSchema.parse(request.params);
    const updated = await leaveService.toggleLeaveTypeActive(
      getPrincipal(request),
      id,
      request.body,
      getRequestId(request),
    );
    sendData(request, response, { leaveType: updated });
  },

  async getMyBalances(request: Request, response: Response) {
    const query = myBalancesQuerySchema.parse(request.query);
    const result = await leaveService.getMyBalances(getPrincipal(request), query.year);
    sendData(request, response, result);
  },

  async listBalances(request: Request, response: Response) {
    const result = await leaveService.listBalances(getPrincipal(request), request.query);
    sendData(request, response, result);
  },

  async getBalanceLedger(request: Request, response: Response) {
    const { balanceId } = leaveBalanceIdParamsSchema.parse(request.params);
    const result = await leaveService.getBalanceLedger(getPrincipal(request), balanceId);
    sendData(request, response, result);
  },

  async initializeYear(request: Request, response: Response) {
    const result = await leaveService.initializeYearBalances(
      getPrincipal(request),
      request.body,
      getRequestId(request),
    );
    sendData(request, response, result);
  },

  async carryForward(request: Request, response: Response) {
    const result = await leaveService.carryForwardBalances(
      getPrincipal(request),
      request.body,
      getRequestId(request),
    );
    sendData(request, response, result);
  },

  async adjustBalance(request: Request, response: Response) {
    const result = await leaveService.adjustBalance(
      getPrincipal(request),
      request.body,
      getRequestId(request),
    );
    sendData(request, response, { balance: result });
  },

  async previewRequest(request: Request, response: Response) {
    const result = await leaveService.previewRequest(getPrincipal(request), request.body);
    sendData(request, response, result);
  },

  async createRequest(request: Request, response: Response) {
    const created = await leaveService.createRequest(
      getPrincipal(request),
      request.body ?? {},
      request.file,
      getRequestId(request),
    );
    sendData(request, response, { request: created }, 201);
  },

  async uploadRequestAttachment(request: Request, response: Response) {
    const { id } = leaveRequestIdParamsSchema.parse(request.params);
    if (!request.file) {
      throw new AppError('VALIDATION_ERROR', 'Choose a supporting document to upload.', 422);
    }
    const updated = await leaveService.uploadRequestAttachment(
      getPrincipal(request),
      id,
      request.file,
      getRequestId(request),
    );
    sendData(request, response, { request: updated });
  },

  async downloadRequestAttachment(request: Request, response: Response) {
    const { id } = leaveRequestIdParamsSchema.parse(request.params);
    const inline = request.query.inline === '1' || request.query.inline === 'true';
    const fileMeta = await leaveService.resolveAttachmentDownload(
      getPrincipal(request),
      id,
      inline,
      getRequestId(request),
    );
    await sendPrivateFile(request, response, {
      storageName: fileMeta.storageName,
      mimeType: fileMeta.mimeType,
      originalName: fileMeta.originalName,
      inline,
    });
  },

  async listRequests(request: Request, response: Response) {
    const result = await leaveService.listRequests(getPrincipal(request), request.query);
    sendData(request, response, result);
  },

  async getCalendar(request: Request, response: Response) {
    const result = await leaveService.getCalendar(getPrincipal(request), request.query);
    sendData(request, response, result);
  },

  async decideRequest(request: Request, response: Response) {
    const { id } = leaveRequestIdParamsSchema.parse(request.params);
    const updated = await leaveService.decideRequest(
      getPrincipal(request),
      id,
      request.body,
      getRequestId(request),
    );
    sendData(request, response, { request: updated });
  },

  async cancelRequest(request: Request, response: Response) {
    const { id } = leaveRequestIdParamsSchema.parse(request.params);
    const updated = await leaveService.cancelRequest(
      getPrincipal(request),
      id,
      request.body,
      getRequestId(request),
    );
    sendData(request, response, { request: updated });
  },

  async revokeRequest(request: Request, response: Response) {
    const { id } = leaveRequestIdParamsSchema.parse(request.params);
    const updated = await leaveService.revokeRequest(
      getPrincipal(request),
      id,
      request.body,
      getRequestId(request),
    );
    sendData(request, response, { request: updated });
  },
};
