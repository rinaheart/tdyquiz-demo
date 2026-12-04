export interface AssetsBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: AssetsBinding;
}

const JSON_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...JSON_HEADERS,
      ...extraHeaders,
    },
  });
}

export function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

export async function handleApiRequest(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);

  if (pathname === '/api/health') {
    if (request.method === 'GET' || request.method === 'HEAD') {
      return new Response(
        request.method === 'HEAD' ? null : JSON.stringify({ ok: true }),
        {
          status: 200,
          headers: JSON_HEADERS,
        },
      );
    }

    return jsonResponse({ error: 'Method Not Allowed' }, 405, {
      allow: 'GET, HEAD',
    });
  }

  return jsonResponse({ error: 'Not Found' }, 404);
}

const worker = {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (isApiPath(pathname)) {
      return handleApiRequest(request);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return jsonResponse({ error: 'Static assets binding is unavailable' }, 500);
  },
};

export default worker;
