import fastify, { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { setupAuthRoutes } from './routes/authRoutes.js';
import { setupPresentationRoutes } from './routes/presentationRoutes.js';
import { setupRunRoutes } from './routes/runRoutes.js';
import { setupAssistantRoutes } from './routes/assistantRoutes.js';
import { setupRepairRoutes } from './routes/repairRoutes.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = fastify({
    logger: true,
    ajv: {
      customOptions: {
        removeAdditional: 'all',
        coerceTypes: true,
        useDefaults: true,
      },
    },
  });

  const isProduction = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
  const rawOrigins = process.env.FRONTEND_ORIGIN
    ? process.env.FRONTEND_ORIGIN.split(',')
        .map((o) => o.trim())
        .filter(Boolean)
    : [];
  const explicitOrigins = rawOrigins.filter((o) => o !== '*' && !o.includes('*'));

  if (process.env.VERCEL_URL) {
    explicitOrigins.push(`https://${process.env.VERCEL_URL}`);
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    explicitOrigins.push(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  }

  let allowedOrigin:
    | boolean
    | string
    | RegExp
    | Array<string | RegExp>
    | ((origin: string | undefined, cb: (err: Error | null, allow: boolean) => void) => void) =
    false;

  if (!isProduction && rawOrigins.includes('*')) {
    allowedOrigin = true;
  } else if (explicitOrigins.length > 0) {
    if (isProduction && rawOrigins.some((o) => o === '*' || o.includes('*'))) {
      app.log.warn(
        'Wildcard CORS origin is disallowed in production; using explicit origins only.',
      );
    }
    const allowedSet = new Set(explicitOrigins);
    allowedOrigin = (
      reqOrigin: string | undefined,
      cb: (err: Error | null, allow: boolean) => void,
    ) => {
      if (
        !reqOrigin ||
        allowedSet.has(reqOrigin) ||
        (!isProduction && reqOrigin.endsWith('.trycloudflare.com'))
      ) {
        cb(null, true);
      } else {
        cb(null, false);
      }
    };
  } else {
    app.log.warn('FRONTEND_ORIGIN not set, CORS restricted to empty.');
  }

  await app.register(cors, {
    origin: allowedOrigin,
  });

  await app.register(rateLimit as any, {
    max: 100,
    timeWindow: '1 minute',
  });

  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    throw new Error('FATAL: JWT_SECRET environment variable is required.');
  }

  await app.register(jwt, {
    secret: jwtSecret,
  });

  await app.register(multipart, {
    limits: {
      fileSize: 50 * 1024 * 1024, // 50MB
    },
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid input data', details: error.errors },
      });
    }
    if (error.statusCode) {
      return reply.status(error.statusCode).send(error);
    }
    app.log.error(error);
    return reply
      .status(500)
      .send({ error: { code: 'INTERNAL_ERROR', message: 'Internal Server Error' } });
  });

  app.decorate('authenticate', async function (request: any, reply: any) {
    try {
      await request.jwtVerify();
    } catch (err) {
      reply.send(err);
    }
  });

  app.get('/api/health', async (request, reply) => {
    const commit = process.env.GIT_COMMIT || '03082d8';
    try {
      const { prisma } = await import('./config/prisma.js');
      await prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', version: '0.1.2', commit, database: 'connected' };
    } catch (e) {
      reply.status(503);
      return { status: 'error', version: '0.1.2', commit, database: 'disconnected' };
    }
  });

  // Register Routes
  app.register(setupAuthRoutes, { prefix: '/api/auth' });
  app.register(setupPresentationRoutes, { prefix: '/api/presentations' });
  app.register(setupRunRoutes, { prefix: '/api/runs' });
  app.register(setupAssistantRoutes, { prefix: '/api/assistant' });
  app.register(setupRepairRoutes, { prefix: '/api/repair' });

  return app;
}
