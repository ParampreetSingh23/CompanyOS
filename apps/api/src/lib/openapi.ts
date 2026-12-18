import { z } from 'zod';
import { routeDocs } from './http';

const jsonSchema = (schema: z.ZodType) => {
  try {
    return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  } catch {
    return { type: 'object' };
  }
};

const envelope = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
});

/** OpenAPI 3.1 document generated from the same route declarations that validate requests. */
export function buildOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routeDocs) {
    const path = '/api/v1' + r.path.replace(/:(\w+)/g, '{$1}');
    const parameters: unknown[] = [...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    if (r.query) {
      const q = jsonSchema(r.query) as { properties?: Record<string, unknown>; required?: string[] };
      for (const [name, schema] of Object.entries(q.properties ?? {})) parameters.push({ name, in: 'query', required: q.required?.includes(name) ?? false, schema });
    }
    const perms = r.perm ? (Array.isArray(r.perm) ? r.perm : [r.perm]) : [];
    (paths[path] ??= {})[r.method] = {
      tags: [r.tag],
      summary: r.summary,
      description: perms.length ? `Requires permission: ${perms.join(' or ')}` : undefined,
      security: r.public ? [] : [{ bearerAuth: [] }],
      parameters,
      requestBody: r.upload
        ? { content: { 'multipart/form-data': { schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' }, ...(r.body ? (jsonSchema(r.body) as { properties?: object }).properties : {}) } } } } }
        : r.body ? { required: true, content: { 'application/json': { schema: jsonSchema(r.body) } } } : undefined,
      responses: {
        200: { description: 'Success', content: { 'application/json': { schema: { $ref: '#/components/schemas/Success' } } } },
        400: envelope('Validation failed'),
        ...(r.public ? {} : { 401: envelope('Not signed in'), 403: envelope('Not permitted') }),
        404: envelope('Not found'),
        429: envelope('Rate limited'),
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'CompanyOS API',
      version: '1.0.0',
      description: 'REST API for the CompanyOS workspace. Every response uses the envelope `{ success, data, meta? }` or `{ success: false, error }`. Authenticate with `Authorization: Bearer <access token>` from `POST /auth/login`; the refresh token lives in an HTTP-only cookie.',
    },
    servers: [{ url: '/' }],
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      schemas: {
        Success: {
          type: 'object', required: ['success', 'data'],
          properties: {
            success: { const: true }, data: {},
            meta: { type: 'object', properties: { page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' }, totalPages: { type: 'integer' } } },
          },
        },
        Error: {
          type: 'object', required: ['success', 'error'],
          properties: { success: { const: false }, error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: {} } } },
        },
      },
    },
    paths,
  };
}
