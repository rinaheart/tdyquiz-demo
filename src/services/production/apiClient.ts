export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type TokenProvider = (forceRefresh?: boolean) => Promise<string | null>;

export interface ApiClientOptions {
  baseUrl?: string;
  getToken: TokenProvider;
  fetchImpl?: typeof fetch;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly getToken: TokenProvider;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ApiClientOptions) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
    this.getToken = options.getToken;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async buildHeaders(
    forceRefresh: boolean,
    hasBody: boolean,
  ): Promise<Record<string, string>> {
    const headers: Record<string, string> = {};
    if (hasBody) {
      headers['content-type'] = 'application/json';
    }
    const token = await this.getToken(forceRefresh);
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }
    return headers;
  }

  private async parseError(res: Response): Promise<ApiClientError> {
    let rawText = '';
    try {
      rawText = await res.text();
    } catch {
      return new ApiClientError(
        res.status,
        'HTTP_ERROR',
        `Yêu cầu thất bại với mã HTTP ${res.status}.`,
      );
    }

    if (rawText) {
      try {
        const parsed = JSON.parse(rawText) as {
          error?:
            | string
            | {
                code?: string;
                message?: string;
                details?: unknown;
              };
        };

        if (typeof parsed.error === 'string') {
          return new ApiClientError(res.status, 'HTTP_ERROR', parsed.error);
        }

        if (parsed.error && typeof parsed.error === 'object') {
          return new ApiClientError(
            res.status,
            parsed.error.code ?? 'HTTP_ERROR',
            parsed.error.message ?? `Lỗi API (${res.status}).`,
            parsed.error.details,
          );
        }
      } catch {
        // Fallback to raw text
      }
    }

    return new ApiClientError(
      res.status,
      'HTTP_ERROR',
      rawText || `Yêu cầu thất bại với mã HTTP ${res.status}.`,
    );
  }

  public async request<T>(
    path: string,
    options?: {
      method?: string;
      body?: unknown;
    },
  ): Promise<T> {
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const method = (options?.method ?? 'GET').toUpperCase();
    const hasBody = options?.body !== undefined;
    const bodyString = hasBody ? JSON.stringify(options.body) : undefined;

    let res = await this.fetchImpl(url, {
      method,
      headers: await this.buildHeaders(false, hasBody),
      body: bodyString,
    });

    // Retry once on 401 by forcing a fresh Firebase ID Token
    if (res.status === 401) {
      const refreshedToken = await this.getToken(true);
      if (refreshedToken) {
        const retryHeaders: Record<string, string> = {
          authorization: `Bearer ${refreshedToken}`,
        };
        if (hasBody) {
          retryHeaders['content-type'] = 'application/json';
        }
        res = await this.fetchImpl(url, {
          method,
          headers: retryHeaders,
          body: bodyString,
        });
      }
    }

    if (!res.ok) {
      throw await this.parseError(res);
    }

    if (res.status === 204) {
      return undefined as T;
    }

    const text = await res.text();
    if (!text) {
      return undefined as T;
    }
    return JSON.parse(text) as T;
  }

  public get<T>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'GET' });
  }

  public post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, { method: 'POST', body });
  }

  public put<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, { method: 'PUT', body });
  }

  public patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, { method: 'PATCH', body });
  }

  public delete<T>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'DELETE' });
  }
}
