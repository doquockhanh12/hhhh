import { calculateQuote, QuoteValidationError } from './quote.mjs';

const ENVIRONMENTS = new Set(['local', 'staging', 'production']);
const MAX_BODY_BYTES = 8192;
const COURSES = [
  { id: 'ie104', code: 'IE104', name: 'Internet & Công nghệ Web', samplePrice: 100000 },
  { id: 'se104', code: 'SE104', name: 'Nhập môn Công nghệ Phần mềm', samplePrice: 150000 }
];

function contextFor(env = {}) {
  const environment = String(env.ENVIRONMENT || 'local');
  const incident = String(env.DEMO_INCIDENT || 'none');
  const actualVersion = env.CF_VERSION_METADATA?.id;
  return {
    environment: ENVIRONMENTS.has(environment) ? environment : 'invalid',
    releaseId: String(env.RELEASE_ID || 'local').slice(0, 80),
    versionId: typeof actualVersion === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(actualVersion) ? actualVersion : null,
    requestId: crypto.randomUUID(),
    observedAt: new Date().toISOString(),
    degraded: incident === 'quote-unavailable' || !ENVIRONMENTS.has(environment) || !['none', 'quote-unavailable'].includes(incident)
  };
}

function responseJson(payload, status, info) {
  return new Response(JSON.stringify({ ...payload, environment: info.environment, releaseId: info.releaseId, versionId: info.versionId, requestId: info.requestId, observedAt: info.observedAt }, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Request-ID': info.requestId,
      'X-Demo-Release': info.releaseId
    }
  });
}

function errorJson(code, message, status, info) {
  return responseJson({ error: { code, message } }, status, info);
}

async function boundedJson(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return { error: ['UNSUPPORTED_MEDIA_TYPE', 'Gửi dữ liệu với Content-Type: application/json.', 415] };
  }
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) {
    return { error: ['BODY_TOO_LARGE', 'Dữ liệu yêu cầu vượt quá giới hạn của demo.', 413] };
  }
  if (!request.body) return { error: ['INVALID_JSON', 'Thiếu dữ liệu JSON.', 400] };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return { error: ['BODY_TOO_LARGE', 'Dữ liệu yêu cầu vượt quá giới hạn của demo.', 413] };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected object');
    if (Object.keys(data).some(key => !['price', 'discountPercent'].includes(key))) {
      return { error: ['UNKNOWN_FIELD', 'Demo chỉ nhận price và discountPercent.', 400] };
    }
    return { data };
  } catch {
    return { error: ['INVALID_JSON', 'Dữ liệu JSON không hợp lệ.', 400] };
  }
}

export default {
  async fetch(request, env = {}) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) {
      if (env.ASSETS?.fetch) return env.ASSETS.fetch(request);
      return new Response('Static Assets binding is not configured.', { status: 404 });
    }
    const info = contextFor(env);
    if (pathname === '/api/health' && request.method === 'GET') {
      return responseJson({ status: info.degraded ? 'degraded' : 'ok', service: 'ie104-worker-demo', components: { quote: info.degraded ? 'unavailable' : 'ready' } }, info.degraded ? 503 : 200, info);
    }
    if (pathname === '/api/config' && request.method === 'GET') {
      // This explicit allowlist never spreads env or exposes credentials.
      const runtime = info.environment === 'local' && env.LOCAL_NODE_ADAPTER === '1' ? 'Node.js local adapter (Worker fetch handler)' : 'Cloudflare Workers';
      return responseJson({ runtime, apiBase: '/api', demoOnly: true }, 200, info);
    }
    if (pathname === '/api/courses' && request.method === 'GET') {
      return responseJson({ courses: COURSES, note: 'Giá chỉ dùng để minh họa, không phải học phí chính thức.' }, 200, info);
    }
    if (pathname === '/api/quote' && request.method === 'POST') {
      if (info.degraded) {
        console.warn(JSON.stringify({ event: 'quote_unavailable', requestId: info.requestId, releaseId: info.releaseId, environment: info.environment, status: 503, at: info.observedAt }));
        return errorJson('DEMO_UNAVAILABLE', 'Dịch vụ báo giá demo đang gián đoạn. Hãy kiểm tra bản phát hành và monitoring.', 503, info);
      }
      try {
        const parsed = await boundedJson(request);
        if (parsed.error) return errorJson(...parsed.error, info);
        const quote = calculateQuote(parsed.data);
        console.log(JSON.stringify({ event: 'quote_completed', requestId: info.requestId, releaseId: info.releaseId, environment: info.environment, status: 200, at: info.observedAt }));
        return responseJson({ quote }, 200, info);
      } catch (error) {
        if (error instanceof QuoteValidationError) return errorJson(error.code, error.message, 400, info);
        console.error(JSON.stringify({ event: 'quote_error', requestId: info.requestId, releaseId: info.releaseId, environment: info.environment, status: 500, at: info.observedAt }));
        return errorJson('INTERNAL_ERROR', 'Không thể xử lý yêu cầu demo.', 500, info);
      }
    }
    const known = ['/api/health', '/api/config', '/api/courses', '/api/quote'].includes(pathname);
    if (known) {
      const response = errorJson('METHOD_NOT_ALLOWED', 'Phương thức HTTP không được hỗ trợ.', 405, info);
      response.headers.set('Allow', pathname === '/api/quote' ? 'POST' : 'GET');
      return response;
    }
    return errorJson('NOT_FOUND', 'API không tồn tại.', 404, info);
  }
};
