export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'INSUFFICIENT_QUESTIONS'
  | 'TOPIC_FORBIDDEN'
  | 'REQUEST_ALREADY_REVIEWED'
  | 'ATTEMPT_NOT_IN_PROGRESS'
  | 'ATTEMPT_NOT_SUBMITTED'
  | 'EMAIL_CONFLICT'
  | 'IDENTITY_CONFLICT'
  | 'ATTEMPT_FINALIZING'
  | 'ACCOUNT_BLOCKED'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMIT_EXCEEDED'
  | 'RATE_LIMITED'
  | 'RATE_LIMIT_UNAVAILABLE'
  | 'METHOD_NOT_ALLOWED'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export const JSON_SECURITY_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

export class ApiHttpError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: unknown;
  readonly headers?: Record<string, string>;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    options?: {
      details?: unknown;
      headers?: Record<string, string>;
    },
  ) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.code = code;
    this.details = options?.details;
    this.headers = options?.headers;
  }
}

export function jsonApiResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...JSON_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

export function apiErrorResponse(error: unknown): Response {
  if (error instanceof ApiHttpError) {
    return jsonApiResponse(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      },
      error.status,
      error.headers,
    );
  }

  console.error('[worker/api] Unhandled API error', error);
  return jsonApiResponse(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Đã xảy ra lỗi máy chủ nội bộ. Vui lòng thử lại sau.',
      },
    },
    500,
  );
}
