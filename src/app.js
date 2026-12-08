import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { errorHandler } from './middlewares/error-handler.js';
import { notFound } from './middlewares/not-found.js';
import { localFilesRouter } from './lib/storage.js';
import { requestId } from './middlewares/request-id.js';
import healthRoutes from './modules/health/health.routes.js';
import snapRoutes from './modules/webhook/webhook.routes.js';
import apiRoutes from './routes/index.js';
import { serve, setup } from 'swagger-ui-express';
import { bundleOpenApi } from './utils/openapi-bundle.js';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// $ref ke docs/openapi/components/*.yaml digabung di server agar Swagger UI tak perlu mengambilnya dari browser.
const swaggerDoc = bundleOpenApi(path.join(__dirname, '../docs/openapi.yaml'));

export const createApp = () => {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // IP asli untuk rate limit login

  app.use(requestId);
  app.use(helmet());
  app.use(cors({ origin: env.corsOrigins, exposedHeaders: ['X-Request-Id', 'Retry-After', 'Location', 'Content-Disposition'] }));
  if (env.nodeEnv !== 'test') {
    morgan.token('id', (req) => req.id);
    app.use(morgan(':id :method :url :status :response-time ms'));
  }

  // Webhook SNAP (QR-05): parser & format galat sendiri (bukan envelope standar), jadi dipasang sebelum parser global.
  app.use('/snap', snapRoutes);

  // rawBody disimpan untuk verifikasi HMAC webhook QRIS (tanda tangan dihitung dari body mentah).
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, res, buf) => {
        req.rawBody = buf;
      },
    }),
  );

  app.use('/health', healthRoutes);
  // Driver storage local (dev/test tanpa R2): penyaji signed URL berkas privat.
  if (env.storage.provider === 'local') app.use('/_files', localFilesRouter());
  app.use(env.apiPrefix, apiRoutes);

  app.use('/api-docs', serve, setup(swaggerDoc));

  app.use(notFound);
  app.use(errorHandler);

  return app;
};
