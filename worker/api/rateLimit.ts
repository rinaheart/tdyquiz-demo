import { ApiHttpError } from './httpError';

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface RateLimitBindings {
  RL_AUTH?: RateLimitBinding;
  RL_ACCESS_REQUESTS?: RateLimitBinding;
  RL_TEACHER_ADMIN?: RateLimitBinding;
  RL_QUESTION_IMPORT?: RateLimitBinding;
  RL_ATTEMPTS?: RateLimitBinding;
}

export function resolveClientIpKey(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) {
    return `ip:${cfIp.slice(0, 64)}`;
  }
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwarded) {
    return `ip:${forwarded.slice(0, 64)}`;
  }
  return 'ip:unknown';
}

export async function enforceRateLimit(
  binding: RateLimitBinding | undefined,
  key: string,
  message = 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.',
  retryAfterSeconds = 60,
): Promise<void> {
  if (!binding) {
    return;
  }

  const outcome = await binding.limit({ key });
  if (!outcome.success) {
    throw new ApiHttpError(429, 'RATE_LIMIT_EXCEEDED', message, {
      headers: {
        'retry-after': String(retryAfterSeconds),
      },
      details: {
        retryAfterSeconds,
      },
    });
  }
}
