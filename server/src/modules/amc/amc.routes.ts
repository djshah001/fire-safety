import { Router } from 'express';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { computeFileSha256 } from '../../infrastructure/storage/fileSignature.js';
import {
  createPrivateUpload,
  removePrivateFile,
  sendPrivateFile,
} from '../../infrastructure/storage/localFileStorage.js';
import {
  requireAuthentication,
  requireCsrf,
  requirePermission,
} from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import { AmcService } from './amc.service.js';
import { AmcTemplateService } from './amcTemplate.service.js';
import { AmcTicketService } from './amcTicket.service.js';
import { AmcVisitService, type UploadedAmcPhoto } from './amcVisit.service.js';

const amcService = new AmcService();
const amcTemplateService = new AmcTemplateService();
const amcVisitService = new AmcVisitService();
const amcTicketService = new AmcTicketService();

const visitPhotoUpload = createPrivateUpload({
  policy: 'amcVisitPhoto',
  preValidate: async (req) => {
    await amcVisitService.assertCanCompleteVisit(
      getPrincipal(req),
      req.params.visitId as string,
    );
  },
});

async function prepareVisitPhotos(files: Express.Multer.File[]) {
  const prepared: UploadedAmcPhoto[] = [];
  for (const file of files) {
    prepared.push({
      storageName: file.filename,
      originalName: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      checksumSha256: await computeFileSha256(file.path),
    });
  }
  return prepared;
}

export function createAmcRouter() {
  const router = Router();
  router.use(requireAuthentication);

  // Lookups (customers, sites, warehouses, items, templates, users, handed-over projects)
  router.get(
    '/lookups',
    requirePermission('amc.contract.read'),
    async (req, res, next) => {
      try {
        const data = await amcService.getLookups(getPrincipal(req));
        sendData(req, res, data);
      } catch (err) {
        next(err);
      }
    },
  );

  // Checklist Templates
  router.get(
    '/checklist-templates',
    requirePermission('amc.contract.read'),
    async (req, res, next) => {
      try {
        const data = await amcTemplateService.listTemplates(
          getPrincipal(req),
          req.query,
        );
        sendData(req, res, data);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/checklist-templates/:templateId',
    requirePermission('amc.contract.read'),
    async (req, res, next) => {
      try {
        const template = await amcTemplateService.getTemplate(
          getPrincipal(req),
          req.params.templateId as string,
        );
        sendData(req, res, { template });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/checklist-templates',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const template = await amcTemplateService.createTemplate(
          getPrincipal(req),
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { template }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/checklist-templates/:templateId',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const template = await amcTemplateService.updateTemplate(
          getPrincipal(req),
          req.params.templateId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { template });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/checklist-templates/:templateId/status',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const template = await amcTemplateService.setTemplateStatus(
          getPrincipal(req),
          req.params.templateId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { template });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/checklist-templates/:templateId/clone',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const template = await amcTemplateService.cloneTemplate(
          getPrincipal(req),
          req.params.templateId as string,
          getRequestId(req),
        );
        sendData(req, res, { template }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  // Contracts
  router.get(
    '/contracts',
    requirePermission('amc.contract.read'),
    async (req, res, next) => {
      try {
        const data = await amcService.listContracts(getPrincipal(req), req.query);
        sendData(req, res, data);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/contracts/:id',
    requirePermission('amc.contract.read'),
    async (req, res, next) => {
      try {
        const contract = await amcService.getContract(
          getPrincipal(req),
          req.params.id as string,
        );
        sendData(req, res, { contract });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/contracts',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const contract = await amcService.createContract(
          getPrincipal(req),
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { contract }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/contracts/from-project/:projectId/preview',
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const data = await amcService.previewAssetsFromProject(
          getPrincipal(req),
          req.params.projectId as string,
        );
        sendData(req, res, data);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/contracts/from-project/:projectId',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const contract = await amcService.createFromProject(
          getPrincipal(req),
          req.params.projectId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { contract }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/contracts/:id',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const contract = await amcService.updateContract(
          getPrincipal(req),
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { contract });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/contracts/:id/activate',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const contract = await amcService.activateContract(
          getPrincipal(req),
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { contract });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/contracts/:id/cancel',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const contract = await amcService.cancelContract(
          getPrincipal(req),
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { contract });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/contracts/:id/renew',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const contract = await amcService.renewContract(
          getPrincipal(req),
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { contract }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/contracts/:id/create-renewal-lead',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const lead = await amcService.createRenewalLead(
          getPrincipal(req),
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { lead }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  // Installed Assets
  router.get(
    '/contracts/:id/assets',
    requirePermission('amc.contract.read'),
    async (req, res, next) => {
      try {
        const contract = await amcService.getContract(
          getPrincipal(req),
          req.params.id as string,
        );
        sendData(req, res, { assets: contract.assets });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/contracts/:id/assets',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const asset = await amcService.addAsset(
          getPrincipal(req),
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { asset }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/contracts/:id/assets/:assetId',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const asset = await amcService.updateAsset(
          getPrincipal(req),
          req.params.id as string,
          req.params.assetId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { asset });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/contracts/:id/assets/:assetId',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const asset = await amcService.deleteAsset(
          getPrincipal(req),
          req.params.id as string,
          req.params.assetId as string,
          getRequestId(req),
        );
        sendData(req, res, { asset });
      } catch (err) {
        next(err);
      }
    },
  );

  // PM Visits
  router.get(
    '/visits',
    requirePermission('amc.visit.read'),
    async (req, res, next) => {
      try {
        const data = await amcVisitService.listVisits(getPrincipal(req), req.query);
        sendData(req, res, data);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/visits/:visitId',
    requirePermission('amc.visit.read'),
    async (req, res, next) => {
      try {
        const visit = await amcVisitService.getVisit(
          getPrincipal(req),
          req.params.visitId as string,
        );
        sendData(req, res, { visit });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/visits/:visitId/assign',
    requireCsrf,
    requirePermission('amc.visit.execute'),
    async (req, res, next) => {
      try {
        const visit = await amcVisitService.assignVisit(
          getPrincipal(req),
          req.params.visitId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { visit });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/visits/:visitId/start',
    requireCsrf,
    requirePermission('amc.visit.execute'),
    async (req, res, next) => {
      try {
        const visit = await amcVisitService.startVisit(
          getPrincipal(req),
          req.params.visitId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { visit });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/visits/:visitId/return',
    requireCsrf,
    requirePermission('amc.visit.verify'),
    async (req, res, next) => {
      try {
        const visit = await amcVisitService.returnVisit(
          getPrincipal(req),
          req.params.visitId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { visit });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/visits/:visitId/cancel',
    requireCsrf,
    requirePermission('amc.contract.manage'),
    async (req, res, next) => {
      try {
        const visit = await amcVisitService.cancelVisit(
          getPrincipal(req),
          req.params.visitId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { visit });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/visits/:visitId/create-ticket',
    requireCsrf,
    requirePermission('amc.ticket.manage'),
    async (req, res, next) => {
      try {
        const ticket = await amcTicketService.createTicketFromVisit(
          getPrincipal(req),
          req.params.visitId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { ticket }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/visits/:visitId/complete',
    requireCsrf,
    requirePermission('amc.visit.execute'),
    visitPhotoUpload.array('photos', 5),
    async (req, res, next) => {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      try {
        const photos = await prepareVisitPhotos(files);
        const visit = await amcVisitService.completeVisit(
          getPrincipal(req),
          req.params.visitId as string,
          req.body,
          photos,
          getRequestId(req),
        );
        sendData(req, res, { visit });
      } catch (err) {
        await Promise.all(
          files.map((f) => removePrivateFile(f.filename).catch(() => {})),
        );
        next(err);
      }
    },
  );

  router.post(
    '/visits/:visitId/verify',
    requireCsrf,
    requirePermission('amc.visit.verify'),
    async (req, res, next) => {
      try {
        const visit = await amcVisitService.verifyVisit(
          getPrincipal(req),
          req.params.visitId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { visit });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/visits/:visitId/pdf',
    requirePermission('amc.visit.read'),
    async (req, res, next) => {
      try {
        const file = await amcVisitService.getVisitPdfFile(
          getPrincipal(req),
          req.params.visitId as string,
        );
        await sendPrivateFile(req, res, {
          filePath: file.filePath,
          mimeType: file.mimeType,
          originalName: file.filename,
          inline: true,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/visits/:visitId/photos/:photoIndex',
    requirePermission('amc.visit.read'),
    async (req, res, next) => {
      try {
        const index = Number(req.params.photoIndex);
        const file = await amcVisitService.getVisitPhotoFile(
          getPrincipal(req),
          req.params.visitId as string,
          Number.isFinite(index) ? index : -1,
        );
        await sendPrivateFile(req, res, {
          filePath: file.filePath,
          mimeType: file.mimeType,
          originalName: file.filename,
          inline: true,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // Breakdown Tickets
  router.get(
    '/tickets',
    requirePermission('amc.ticket.read'),
    async (req, res, next) => {
      try {
        const data = await amcTicketService.listTickets(
          getPrincipal(req),
          req.query,
        );
        sendData(req, res, data);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/tickets',
    requireCsrf,
    requirePermission('amc.ticket.manage'),
    async (req, res, next) => {
      try {
        const ticket = await amcTicketService.createTicket(
          getPrincipal(req),
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { ticket }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/tickets/:ticketId/assign',
    requireCsrf,
    requirePermission('amc.ticket.manage'),
    async (req, res, next) => {
      try {
        const ticket = await amcTicketService.assignTicket(
          getPrincipal(req),
          req.params.ticketId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { ticket });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/tickets/:ticketId/start',
    requireCsrf,
    requirePermission('amc.ticket.manage'),
    async (req, res, next) => {
      try {
        const ticket = await amcTicketService.startTicket(
          getPrincipal(req),
          req.params.ticketId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { ticket });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/tickets/:ticketId/cancel',
    requireCsrf,
    requirePermission('amc.ticket.manage'),
    async (req, res, next) => {
      try {
        const ticket = await amcTicketService.cancelTicket(
          getPrincipal(req),
          req.params.ticketId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { ticket });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/tickets/:ticketId/resolve',
    requireCsrf,
    requirePermission('amc.ticket.manage'),
    async (req, res, next) => {
      try {
        const ticket = await amcTicketService.resolveTicket(
          getPrincipal(req),
          req.params.ticketId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { ticket });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/tickets/:ticketId/close',
    requireCsrf,
    requirePermission('amc.ticket.manage'),
    async (req, res, next) => {
      try {
        const ticket = await amcTicketService.closeTicket(
          getPrincipal(req),
          req.params.ticketId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { ticket });
      } catch (err) {
        next(err);
      }
    },
  );

  // Spare parts consumption & availability
  router.get(
    '/spares/stock-availability',
    requirePermission('amc.contract.read'),
    async (req, res, next) => {
      try {
        const data = await amcTicketService.getStockAvailability(
          getPrincipal(req),
          req.query,
        );
        sendData(req, res, data);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/spares/consume',
    requireCsrf,
    requirePermission('amc.spares.consume'),
    async (req, res, next) => {
      try {
        const consumption = await amcTicketService.consumeSparePart(
          getPrincipal(req),
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { consumption }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/spares/:consumptionId/return',
    requireCsrf,
    requirePermission('amc.spares.consume'),
    async (req, res, next) => {
      try {
        const consumption = await amcTicketService.returnSparePart(
          getPrincipal(req),
          req.params.consumptionId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { consumption });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
