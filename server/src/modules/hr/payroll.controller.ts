import type { Request, Response } from 'express';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { sendPrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import { getPrincipal } from '../auth/auth.types.js';
import {
  cancelAdvanceSchema,
  cancelPayrollRunSchema,
  createAdvanceSchema,
  createPayrollAdjustmentSchema,
  createSalaryStructureSchema,
  deactivateSalaryStructureSchema,
  decideAdvanceSchema,
  decidePayrollRunSchema,
  entityIdParamSchema,
  generatePayrollRunSchema,
  listAdvancesQuerySchema,
  listPayrollRunsQuerySchema,
  listSalaryStructuresQuerySchema,
  markPayrollPaidSchema,
  myPayslipsQuerySchema,
  neftExportQuerySchema,
  payrollAdjustmentParamsSchema,
  payrollLineParamsSchema,
  payslipLineIdParamSchema,
  recalculatePayrollRunSchema,
  repayAdvanceSchema,
  submitPayrollRunSchema,
  tallyPayrollExportBodySchema,
  updatePayrollLineSchema,
  updatePtSlabsSchema,
  updateSalaryStructureSchema,
  updateStatutoryConfigSchema,
  waiveAdvanceSchema,
} from './payroll.schemas.js';
import { payrollService } from './payroll.service.js';

export const payrollController = {
  // ---- Statutory Config & PT Slabs ----
  async getStatutoryConfig(request: Request, response: Response) {
    const result = await payrollService.getStatutoryConfig(getPrincipal(request));
    sendData(request, response, result);
  },

  async updateStatutoryConfig(request: Request, response: Response) {
    const input = updateStatutoryConfigSchema.parse(request.body);
    const config = await payrollService.updateStatutoryConfig(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, { config });
  },

  async updatePtSlabs(request: Request, response: Response) {
    const input = updatePtSlabsSchema.parse(request.body);
    const ptSlabs = await payrollService.updatePtSlabs(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, { ptSlabs });
  },

  // ---- Salary Structures ----
  async listSalaryStructures(request: Request, response: Response) {
    const query = listSalaryStructuresQuerySchema.parse(request.query);
    const result = await payrollService.listSalaryStructures(getPrincipal(request), query);
    sendData(request, response, result);
  },

  async createSalaryStructure(request: Request, response: Response) {
    const input = createSalaryStructureSchema.parse(request.body);
    const salaryStructure = await payrollService.createSalaryStructure(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, { salaryStructure }, 201);
  },

  async updateSalaryStructure(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = updateSalaryStructureSchema.parse(request.body);
    const salaryStructure = await payrollService.updateSalaryStructure(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { salaryStructure });
  },

  async deactivateSalaryStructure(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = deactivateSalaryStructureSchema.parse(request.body);
    const salaryStructure = await payrollService.deactivateSalaryStructure(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { salaryStructure });
  },

  // ---- Employee Advances ----
  async listAdvances(request: Request, response: Response) {
    const query = listAdvancesQuerySchema.parse(request.query);
    const result = await payrollService.listAdvances(getPrincipal(request), query);
    sendData(request, response, result);
  },

  async listMyAdvances(request: Request, response: Response) {
    const result = await payrollService.listMyAdvances(getPrincipal(request));
    sendData(request, response, result);
  },

  async getAdvanceLedger(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const result = await payrollService.getAdvanceLedger(getPrincipal(request), id);
    sendData(request, response, result);
  },

  async createAdvance(request: Request, response: Response) {
    const input = createAdvanceSchema.parse(request.body);
    const advance = await payrollService.createAdvance(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, { advance }, 201);
  },

  async decideAdvance(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = decideAdvanceSchema.parse(request.body);
    const advance = await payrollService.decideAdvance(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { advance });
  },

  async cancelAdvance(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = cancelAdvanceSchema.parse(request.body);
    const advance = await payrollService.cancelAdvance(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { advance });
  },

  async repayAdvance(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = repayAdvanceSchema.parse(request.body);
    const advance = await payrollService.repayAdvance(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { advance });
  },

  async waiveAdvance(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = waiveAdvanceSchema.parse(request.body);
    const advance = await payrollService.waiveAdvance(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { advance });
  },

  // ---- Payroll Runs ----
  async listPayrollRuns(request: Request, response: Response) {
    const query = listPayrollRunsQuerySchema.parse(request.query);
    const result = await payrollService.listPayrollRuns(getPrincipal(request), query);
    sendData(request, response, result);
  },

  async getPayrollRun(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const detail = await payrollService.getPayrollRun(getPrincipal(request), id);
    sendData(request, response, detail);
  },

  async generatePayrollRun(request: Request, response: Response) {
    const input = generatePayrollRunSchema.parse(request.body);
    const detail = await payrollService.generatePayrollRun(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, detail, 201);
  },

  async recalculatePayrollRun(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = recalculatePayrollRunSchema.parse(request.body ?? {});
    const detail = await payrollService.recalculatePayrollRun(
      getPrincipal(request),
      id,
      input.expectedVersion,
      getRequestId(request),
    );
    sendData(request, response, detail);
  },

  async updatePayrollLine(request: Request, response: Response) {
    const { id, lineId } = payrollLineParamsSchema.parse(request.params);
    const input = updatePayrollLineSchema.parse(request.body);
    const detail = await payrollService.updatePayrollLine(
      getPrincipal(request),
      id,
      lineId,
      input,
      getRequestId(request),
    );
    sendData(request, response, detail);
  },

  async addPayrollAdjustment(request: Request, response: Response) {
    const { id, lineId } = payrollLineParamsSchema.parse(request.params);
    const input = createPayrollAdjustmentSchema.parse(request.body);
    const detail = await payrollService.addPayrollAdjustment(
      getPrincipal(request),
      id,
      lineId,
      input,
      getRequestId(request),
    );
    sendData(request, response, detail, 201);
  },

  async deletePayrollAdjustment(request: Request, response: Response) {
    const { id, lineId, adjId } = payrollAdjustmentParamsSchema.parse(request.params);
    const detail = await payrollService.deletePayrollAdjustment(
      getPrincipal(request),
      id,
      lineId,
      adjId,
      getRequestId(request),
    );
    sendData(request, response, detail);
  },

  async submitPayrollRun(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = submitPayrollRunSchema.parse(request.body);
    const detail = await payrollService.submitPayrollRun(
      getPrincipal(request),
      id,
      input.expectedVersion,
      getRequestId(request),
    );
    sendData(request, response, detail);
  },

  async decidePayrollRun(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = decidePayrollRunSchema.parse(request.body);
    const detail = await payrollService.decidePayrollRun(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, detail);
  },

  async cancelPayrollRun(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = cancelPayrollRunSchema.parse(request.body);
    const detail = await payrollService.cancelPayrollRun(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, detail);
  },

  async markPayrollPaid(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const input = markPayrollPaidSchema.parse(request.body);
    const detail = await payrollService.markPayrollPaid(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, detail);
  },

  async exportNeftPayout(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const { format } = neftExportQuerySchema.parse(request.query);
    const exported = await payrollService.exportNeftPayout(
      getPrincipal(request),
      id,
      format,
      getRequestId(request),
    );
    response.setHeader('Content-Type', exported.mimeType);
    response.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
    response.setHeader('X-Exported-Count', String(exported.exportedCount));
    response.setHeader('X-Skipped-Unverified-Count', String(exported.skippedUnverifiedCount));
    response.setHeader(
      'X-Skipped-Changed-After-Approval-Count',
      String(exported.skippedChangedAfterApprovalCount),
    );
    response.setHeader('X-Skipped-Hold-Cash-Count', String(exported.skippedHoldOrCashCount));
    response.send(exported.bytes);
  },

  async exportTallyVoucher(request: Request, response: Response) {
    const { id } = entityIdParamSchema.parse(request.params);
    const rawFormat =
      typeof request.query.format === 'string'
        ? request.query.format
        : (request.body as Record<string, unknown> | undefined)?.format;
    const { format } = tallyPayrollExportBodySchema.parse({ format: rawFormat });
    const exported = await payrollService.exportTallyVoucher(
      getPrincipal(request),
      id,
      format,
      getRequestId(request),
    );
    response.setHeader('Content-Type', exported.mimeType);
    response.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
    response.setHeader('X-Export-Number', exported.exportRun.exportNumber);
    response.setHeader('X-Export-Run-Id', exported.exportRun.id);
    response.send(exported.bytes);
  },

  async downloadRunPayslip(request: Request, response: Response) {
    const { id, lineId } = payrollLineParamsSchema.parse(request.params);
    const inline = request.query.inline === '1' || request.query.inline === 'true';
    const file = await payrollService.getRunPayslipFile(
      getPrincipal(request),
      id,
      lineId,
      getRequestId(request),
    );
    if (file.bytes) {
      response.setHeader('Content-Type', file.mimeType);
      response.setHeader(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename="${file.filename}"`,
      );
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.send(file.bytes);
      return;
    }
    await sendPrivateFile(request, response, {
      storageName: file.storageName!,
      mimeType: file.mimeType,
      originalName: file.filename,
      inline,
    });
  },

  async listMyPayslips(request: Request, response: Response) {
    const { year } = myPayslipsQuerySchema.parse(request.query);
    const result = await payrollService.listMyPaidPayslips(getPrincipal(request), year);
    sendData(request, response, result);
  },

  async downloadMyPayslip(request: Request, response: Response) {
    const { lineId } = payslipLineIdParamSchema.parse(request.params);
    const inline = request.query.inline === '1' || request.query.inline === 'true';
    const file = await payrollService.getMyPayslipFile(getPrincipal(request), lineId);
    await sendPrivateFile(request, response, {
      storageName: file.storageName,
      mimeType: file.mimeType,
      originalName: file.filename,
      inline,
    });
  },
};
