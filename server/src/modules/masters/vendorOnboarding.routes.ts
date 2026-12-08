import { Router } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { assertPublicTokenSyntax } from '../../core/http/publicTokenGuard.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { createPrivateUpload, removePrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import {
  onboardingTokenParamsSchema,
  publicOnboardingDocumentBodySchema,
  vendorCreateSchema,
} from './masters.schemas.js';
import { mastersService } from './masters.service.js';

const publicDocUpload = createPrivateUpload({
  policy: 'publicOnboardingDocument',
  preValidate: async (request) => {
    // Reject bogus/expired/exhausted tokens BEFORE Multer reads a single byte to disk.
    const { token } = onboardingTokenParamsSchema.parse(request.params);
    await mastersService.assertPublicOnboardingUploadAllowed(token);
  },
});

export function createPublicVendorOnboardingRouter() {
  const router = Router();
  router.use('/:token', assertPublicTokenSyntax);

  router.get('/:token', async (request, response) => {
    const { token } = onboardingTokenParamsSchema.parse(request.params);
    const data = await mastersService.getPublicOnboardingInvitation(token);
    sendData(request, response, data);
  });

  router.post('/:token/submit', async (request, response) => {
    const { token } = onboardingTokenParamsSchema.parse(request.params);
    const input = vendorCreateSchema.parse(request.body);
    const result = await mastersService.submitPublicOnboarding(token, input, getRequestId(request));
    sendData(request, response, result, 201);
  });

  router.post('/:token/documents', publicDocUpload.single('file'), async (request, response) => {
    try {
      const { token } = onboardingTokenParamsSchema.parse(request.params);
      const { documentType } = publicOnboardingDocumentBodySchema.parse({
        documentType: request.body?.documentType || 'other',
      });
      if (!request.file) throw new AppError('VALIDATION_ERROR', 'Choose a file to upload.', 422);
      const document = await mastersService.uploadPublicOnboardingDocument(token, documentType, request.file);
      sendData(request, response, { document }, 201);
    } catch (error) {
      if (request.file?.filename) {
        await removePrivateFile(request.file.filename).catch(() => undefined);
      }
      throw error;
    }
  });

  return router;
}

