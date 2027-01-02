import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import { apiErrorHandler, requestContext } from '../server/middleware/httpHardening.ts';

function responseMock() {
  const headers = new Map<string, string | number>();
  let finish: (() => void) | undefined;
  const response: Record<string, unknown> = {
    statusCode: 200,
    headersSent: false,
    setHeader(name: string, value: string | number) { headers.set(name.toLowerCase(), value); return this; },
    getHeader(name: string) { return headers.get(name.toLowerCase()); },
    on(event: string, callback: () => void) { if (event === 'finish') finish = callback; return this; },
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
  return { response: response as unknown as Response & { body?: unknown }, headers, finish: () => finish?.() };
}

const mock = responseMock();
let nextCalled = false;
requestContext({ method: 'GET', path: '/api/health' } as Request, mock.response, (() => { nextCalled = true; }) as NextFunction);
assert.equal(nextCalled, true);
assert.ok(mock.headers.get('x-request-id'));
assert.equal(mock.headers.get('x-content-type-options'), 'nosniff');
assert.equal(mock.headers.get('x-frame-options'), 'DENY');
assert.equal(mock.headers.get('referrer-policy'), 'no-referrer');
mock.finish();

const errorResponse = responseMock();
errorResponse.headers.set('x-request-id', 'request-test-123');
apiErrorHandler(new Error('private database password must not leak'), {} as Request, errorResponse.response, (() => {}) as NextFunction);
assert.equal(errorResponse.response.statusCode, 500);
assert.deepEqual(errorResponse.response.body, { error: 'Internal server error.', requestId: 'request-test-123' });
assert.equal(JSON.stringify(errorResponse.response.body).includes('password'), false);

console.log('✓ HTTP request correlation, security headers and sanitized error handling passed.');
