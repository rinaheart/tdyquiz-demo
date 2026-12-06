import { ApiHttpError } from './httpError';

export interface RateLimitOutcome {
  success: boolean;
}

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<RateLimitOutcome>;
}

export interface RateLimitBindings {
  RL_AUTH?: RateLimitBinding;
  RL_ACCESS_REQUESTS?: RateLimitBinding;
  RL_TEACHER_ADMIN?: RateLimitBinding;
  RL_QUESTION_IMPORT?: RateLimitBinding;
  RL_ATTEMPTS?: RateLimitBinding;
}

export interface RateLimitEnforcementOptions {
  message?: string;
  retryAfterSeconds?: number;
  requireBinding?: boolean;
  bindingName?: string;
}

export const DEFAULT_RATE_LIMIT_RETRY_AFTER_SECONDS = 60;

/**
 * Creates a fail-closed sentinel binding used when `REQUIRE_RATE_LIMITS === 'true'`
 * (Staging / Production) and a required Cloudflare `[[ratelimits]]` binding is missing
 * from the Worker runtime environment.
 */
export function createMissingRequiredRateLimitBinding(
  bindingName: string,
): RateLimitBinding {
  return {
    async limit(): Promise<RateLimitOutcome> {
      console.error('[worker] RATE_LIMIT_BINDING_MISSING', bindingName);
      throw new ApiHttpError(
        503,
        'RATE_LIMIT_UNAVAILABLE',
        'Hệ thống kiểm soát lưu lượng tạm thời chưa sẵn sàng. Vui lòng thử lại sau.',
      );
    },
  };
}

/**
 * Enforces a Cloudflare Workers Rate Limiting binding (`[[ratelimits]]`).
 *
 * Behavior:
 * - When `binding` is provided: calls `binding.limit({ key })` and throws `429 RATE_LIMIT_EXCEEDED`
 *   with `Retry-After` if `outcome.success === false`.
 * - When `binding` is undefined and `requireBinding === true` (Production / Staging):
 *   fails closed with HTTP `503 RATE_LIMIT_UNAVAILABLE` and logs `[worker] RATE_LIMIT_BINDING_MISSING`.
 * - When `binding` is undefined and `requireBinding` is not enabled (local / unit test harness
 *   without explicit rate-limit bindings): no-op so local development works seamlessly.
 */
export async function enforceRateLimit(
  binding: RateLimitBinding | undefined,
  key: string,
  messageOrOptions: string | RateLimitEnforcementOptions = 'Bạn đã gửi quá nhiều yêu cầu trong thời gian ngắn. Vui lòng đợi một lát rồi thử lại.',
  retryAfterSeconds = DEFAULT_RATE_LIMIT_RETRY_AFTER_SECONDS,
): Promise<void> {
  const options: RateLimitEnforcementOptions =
    typeof messageOrOptions === 'string'
      ? { message: messageOrOptions, retryAfterSeconds }
      : messageOrOptions;

  const message =
    options.message ??
    'Bạn đã gửi quá nhiều yêu cầu trong thời gian ngắn. Vui lòng đợi một lát rồi thử lại.';
  const retryAfter =
    options.retryAfterSeconds ?? DEFAULT_RATE_LIMIT_RETRY_AFTER_SECONDS;

  if (!binding) {
    if (options.requireBinding) {
      console.error(
        '[worker] RATE_LIMIT_BINDING_MISSING',
        options.bindingName ?? 'UNKNOWN',
      );
      throw new ApiHttpError(
        503,
        'RATE_LIMIT_UNAVAILABLE',
        'Hệ thống kiểm soát lưu lượng tạm thời chưa sẵn sàng. Vui lòng thử lại sau.',
      );
    }
    return;
  }

  const sanitizedKey = key.trim().slice(0, 180) || 'anonymous';
  const outcome = await binding.limit({ key: sanitizedKey });
  if (!outcome.success) {
    throw new ApiHttpError(
      429,
      'RATE_LIMIT_EXCEEDED',
      message,
      {
        details: { retryAfterSeconds: retryAfter },
        headers: { 'retry-after': String(retryAfter) },
      },
    );
  }
}

/**
 * Extracts a safe client IP key from Cloudflare's edge `cf-connecting-ip` header.
 * Never trusts client-spoofable `x-forwarded-for`.
 */
export function resolveClientIpKey(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) {
    return cfIp.slice(0, 64);
  }
  return 'local-ip';
}
