export interface WorkerEnv {
  ASSETS: Fetcher;
  BASIC_AUTH_USER?: string;
  BASIC_AUTH_PASS?: string;
}

const NOINDEX_HEADER = 'noindex, nofollow, noarchive';

async function timingSafeEqualString(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(new Uint8Array(hashA), new Uint8Array(hashB));
}

function unauthorizedResponse(): Response {
  return new Response('認証が必要です (Authentication required)', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="Katsujuku Demo", charset="UTF-8"',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': NOINDEX_HEADER,
    },
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (!env.BASIC_AUTH_USER || !env.BASIC_AUTH_PASS) {
      return new Response('認証設定が未完了です (Service unavailable)', {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
          'X-Robots-Tag': NOINDEX_HEADER,
        },
      });
    }

    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Basic ')) {
      return unauthorizedResponse();
    }

    let decoded: string;
    try {
      decoded = atob(authHeader.slice(6).trim());
    } catch {
      return unauthorizedResponse();
    }

    const separatorIndex = decoded.indexOf(':');
    if (separatorIndex === -1) {
      return unauthorizedResponse();
    }

    const user = decoded.slice(0, separatorIndex);
    const pass = decoded.slice(separatorIndex + 1);

    const [userOk, passOk] = await Promise.all([
      timingSafeEqualString(user, env.BASIC_AUTH_USER),
      timingSafeEqualString(pass, env.BASIC_AUTH_PASS),
    ]);

    if (!userOk || !passOk) {
      return unauthorizedResponse();
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);
    headers.set('X-Robots-Tag', NOINDEX_HEADER);

    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  },
} satisfies ExportedHandler<WorkerEnv>;
