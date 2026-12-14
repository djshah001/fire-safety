import type { Request, Response } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { sendPrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import { getPrincipal } from '../auth/auth.types.js';
import {
  hrDepartmentCreateSchema,
  hrDepartmentUpdateSchema,
  hrDesignationCreateSchema,
  hrDesignationUpdateSchema,
  hrDocumentParamsSchema,
  hrDocumentUploadBodySchema,
  hrEmployeeCreateSchema,
  hrEmployeeListQuerySchema,
  hrEmployeeUpdateSchema,
  hrEntityIdParamsSchema,
  hrLinkableUsersQuerySchema,
  hrMasterListQuerySchema,
  hrShiftCreateSchema,
  hrShiftUpdateSchema,
  hrToggleActiveSchema,
} from './hr.schemas.js';
import { hrService } from './hr.service.js';

export const hrController = {
  async getMe(request: Request, response: Response) {
    const employee = await hrService.getMyProfile(getPrincipal(request));
    sendData(request, response, { employee });
  },

  async getLookups(request: Request, response: Response) {
    const lookups = await hrService.getLookups(getPrincipal(request));
    sendData(request, response, lookups);
  },

  // ---- Departments ----
  async listDepartments(request: Request, response: Response) {
    const query = hrMasterListQuerySchema.parse(request.query);
    const items = await hrService.listDepartments(getPrincipal(request), query);
    sendData(request, response, { items });
  },

  async createDepartment(request: Request, response: Response) {
    const input = hrDepartmentCreateSchema.parse(request.body);
    const department = await hrService.createDepartment(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, { department }, 201);
  },

  async updateDepartment(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    const input = hrDepartmentUpdateSchema.parse(request.body);
    const department = await hrService.updateDepartment(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { department });
  },

  async toggleDepartmentActive(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    const input = hrToggleActiveSchema.parse(request.body);
    const department = await hrService.toggleDepartmentActive(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { department });
  },

  // ---- Designations ----
  async listDesignations(request: Request, response: Response) {
    const query = hrMasterListQuerySchema.parse(request.query);
    const items = await hrService.listDesignations(getPrincipal(request), query);
    sendData(request, response, { items });
  },

  async createDesignation(request: Request, response: Response) {
    const input = hrDesignationCreateSchema.parse(request.body);
    const designation = await hrService.createDesignation(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, { designation }, 201);
  },

  async updateDesignation(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    const input = hrDesignationUpdateSchema.parse(request.body);
    const designation = await hrService.updateDesignation(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { designation });
  },

  async toggleDesignationActive(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    const input = hrToggleActiveSchema.parse(request.body);
    const designation = await hrService.toggleDesignationActive(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { designation });
  },

  // ---- Shifts ----
  async listShifts(request: Request, response: Response) {
    const query = hrMasterListQuerySchema.parse(request.query);
    const items = await hrService.listShifts(getPrincipal(request), query);
    sendData(request, response, { items });
  },

  async createShift(request: Request, response: Response) {
    const input = hrShiftCreateSchema.parse(request.body);
    const shift = await hrService.createShift(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, { shift }, 201);
  },

  async updateShift(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    const input = hrShiftUpdateSchema.parse(request.body);
    const shift = await hrService.updateShift(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { shift });
  },

  async toggleShiftActive(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    const input = hrToggleActiveSchema.parse(request.body);
    const shift = await hrService.toggleShiftActive(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { shift });
  },

  // ---- Employees ----
  async listEmployees(request: Request, response: Response) {
    const query = hrEmployeeListQuerySchema.parse(request.query);
    const result = await hrService.listEmployees(getPrincipal(request), query);
    sendData(request, response, result);
  },

  async listLinkableUsers(request: Request, response: Response) {
    const query = hrLinkableUsersQuerySchema.parse(request.query);
    const items = await hrService.listLinkableUsers(getPrincipal(request), query);
    sendData(request, response, { items });
  },

  async getEmployee(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    const employee = await hrService.getEmployee(
      getPrincipal(request),
      id,
      getRequestId(request),
    );
    sendData(request, response, { employee });
  },

  async createEmployee(request: Request, response: Response) {
    const input = hrEmployeeCreateSchema.parse(request.body);
    const employee = await hrService.createEmployee(
      getPrincipal(request),
      input,
      getRequestId(request),
    );
    sendData(request, response, { employee }, 201);
  },

  async updateEmployee(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    const input = hrEmployeeUpdateSchema.parse(request.body);
    const employee = await hrService.updateEmployee(
      getPrincipal(request),
      id,
      input,
      getRequestId(request),
    );
    sendData(request, response, { employee });
  },

  async verifyEmployeeBank(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    const employee = await hrService.verifyEmployeeBank(
      getPrincipal(request),
      id,
      getRequestId(request),
    );
    sendData(request, response, { employee });
  },

  // ---- KYC Documents ----
  async listEmployeeDocuments(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    const items = await hrService.listEmployeeDocuments(getPrincipal(request), id);
    sendData(request, response, { items });
  },

  async uploadEmployeeDocument(request: Request, response: Response) {
    const { id } = hrEntityIdParamsSchema.parse(request.params);
    if (!request.file) {
      throw new AppError('VALIDATION_ERROR', 'Choose a KYC document file to upload.', 422);
    }
    const input = hrDocumentUploadBodySchema.parse(request.body);
    const document = await hrService.uploadEmployeeDocument(
      getPrincipal(request),
      id,
      input,
      request.file,
      getRequestId(request),
    );
    sendData(request, response, { document }, 201);
  },

  async downloadEmployeeDocument(request: Request, response: Response) {
    const { id, documentId } = hrDocumentParamsSchema.parse(request.params);
    const inline = request.query.inline === '1' || request.query.inline === 'true';
    const doc = await hrService.getEmployeeDocumentForDownload(
      getPrincipal(request),
      id,
      documentId,
      inline,
      getRequestId(request),
    );
    await sendPrivateFile(request, response, {
      storageName: doc.storageName,
      mimeType: doc.mimeType,
      originalName: doc.originalName,
      inline,
    });
  },

  async archiveEmployeeDocument(request: Request, response: Response) {
    const { id, documentId } = hrDocumentParamsSchema.parse(request.params);
    const document = await hrService.archiveEmployeeDocument(
      getPrincipal(request),
      id,
      documentId,
      getRequestId(request),
    );
    sendData(request, response, { document });
  },
};
