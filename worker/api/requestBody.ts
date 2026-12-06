import { ApiHttpError } from './httpError';

export const DEFAULT_MAX_JSON_BODY_BYTES = 128 * 1024; // 128 KiB
export const IMPORT_MAX_JSON_BODY_BYTES = 512 * 1024; // 512 KiB

export async function readRequestBodyBytesWithLimit(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array> {
  // Reject honest oversized Content-Length fast without trusting spoofed small/missing headers
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new ApiHttpError(
        413,
        'PAYLOAD_TOO_LARGE',
        `Dung lượng dữ liệu gửi lên vượt quá giới hạn cho phép (${Math.round(maxBytes / 1024)} KiB).`,
      );
    }
  }

  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // Ignore stream cancel error
          }
          throw new ApiHttpError(
            413,
            'PAYLOAD_TOO_LARGE',
            `Dung lượng dữ liệu gửi lên vượt quá giới hạn cho phép (${Math.round(maxBytes / 1024)} KiB).`,
          );
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const rawBytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      rawBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return rawBytes;
  }

  return new Uint8Array(0);
}

export async function enforceRequestBodyByteLimit(
  request: Request,
  maxBytes = DEFAULT_MAX_JSON_BODY_BYTES,
): Promise<void> {
  await readRequestBodyBytesWithLimit(request, maxBytes);
}

export async function readJsonBodyWithLimit<T = Record<string, unknown>>(
  request: Request,
  options?: { maxBytes?: number },
): Promise<T> {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_JSON_BODY_BYTES;
  let rawBytes: Uint8Array;
  if (request.body) {
    rawBytes = await readRequestBodyBytesWithLimit(request, maxBytes);
  } else {
    const contentLengthHeader = request.headers.get('content-length');
    if (contentLengthHeader) {
      const declaredLength = Number(contentLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        throw new ApiHttpError(
          413,
          'PAYLOAD_TOO_LARGE',
          `Dung lượng dữ liệu gửi lên vượt quá giới hạn cho phép (${Math.round(maxBytes / 1024)} KiB).`,
        );
      }
    }
    const text = await request.text();
    rawBytes = new TextEncoder().encode(text);
    if (rawBytes.byteLength > maxBytes) {
      throw new ApiHttpError(
        413,
        'PAYLOAD_TOO_LARGE',
        `Dung lượng dữ liệu gửi lên vượt quá giới hạn cho phép (${Math.round(maxBytes / 1024)} KiB).`,
      );
    }
  }

  const rawText = new TextDecoder().decode(rawBytes);
  if (!rawText || rawText.trim().length === 0) {
    return {} as T;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Nội dung JSON gửi lên không hợp lệ.',
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Nội dung JSON gửi lên phải là một đối tượng hợp lệ.',
    );
  }

  return parsed as T;
}
