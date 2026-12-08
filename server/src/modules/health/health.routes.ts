import { Router } from 'express';
import { sendData } from '../../core/http/response.js';
import {
  getSchemaVersionStatus,
  type SchemaVersionStatus,
} from '../../infrastructure/database/schemaVersion.js';

export type ReadinessCheck = () => Promise<void>;
export type SchemaStatusCheck = () => Promise<SchemaVersionStatus>;

export function createHealthRouter(
  checkReadiness: ReadinessCheck,
  getSchemaStatus: SchemaStatusCheck = () => getSchemaVersionStatus(),
) {
  const router = Router();

  router.get('/', async (request, response) => {
    const timestamp = new Date().toISOString();
    try {
      await checkReadiness();
      const schema = await getSchemaStatus();
      if (!schema.upToDate) {
        response.status(503).json({
          error: {
            code: 'SCHEMA_OUT_OF_DATE',
            message: 'Database migrations are pending for this silo.',
          },
          data: {
            service: 'fire-safety-api' as const,
            status: 'degraded' as const,
            schemaVersion: schema.schemaVersion,
            expectedVersion: schema.expectedVersion,
            appliedMigrations: schema.appliedMigrations,
            pendingMigrationCount: schema.pendingMigrationCount,
            timestamp,
          },
          requestId: request.id,
        });
        return;
      }

      sendData(request, response, {
        service: 'fire-safety-api' as const,
        status: 'ok' as const,
        schemaVersion: schema.schemaVersion,
        expectedVersion: schema.expectedVersion,
        appliedMigrations: schema.appliedMigrations,
        pendingMigrationCount: schema.pendingMigrationCount,
        timestamp,
      });
    } catch (error) {
      request.log.warn({ err: error }, 'Health summary check failed');
      response.status(503).json({
        error: {
          code: 'NOT_READY',
          message: 'The API is not ready to serve database-backed requests.',
        },
        data: {
          service: 'fire-safety-api' as const,
          status: 'degraded' as const,
          schemaVersion: null,
          expectedVersion: null,
          appliedMigrations: 0,
          pendingMigrationCount: null,
          timestamp,
        },
        requestId: request.id,
      });
    }
  });

  router.get('/live', (request, response) => {
    sendData(request, response, {
      service: 'fire-safety-api' as const,
      status: 'ok' as const,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/ready', async (request, response) => {
    try {
      await checkReadiness();
      sendData(request, response, {
        service: 'fire-safety-api' as const,
        status: 'ready' as const,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      request.log.warn({ err: error }, 'Readiness check failed');
      response.status(503).json({
        error: { code: 'NOT_READY', message: 'The API is not ready to serve database-backed requests.' },
        requestId: request.id,
      });
    }
  });

  return router;
}
