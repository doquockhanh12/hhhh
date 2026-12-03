import { calculateQuote } from './assets/quote.mjs';

const $ = id => document.getElementById(id);
const currency = value => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(value);
const timeLabel = value => new Date(value).toLocaleTimeString('vi-VN', { hour12: false });
const environments = { local: 'Local / Dev', staging: 'Staging', production: 'Production demo', invalid: 'Cấu hình chưa hợp lệ' };
const history = [];
let checkingHealth = false;

function markRelease(data) {
  if (!data || typeof data.environment !== 'string' || typeof data.releaseId !== 'string') return;
  $('environment').textContent = environments[data.environment] || 'Chưa xác nhận';
  $('environment').className = `environment ${Object.hasOwn(environments, data.environment) ? data.environment : 'invalid'}`;
  $('release-id').textContent = data.releaseId.length > 16 ? data.releaseId.slice(0, 12) : data.releaseId;
  $('release-id').title = data.releaseId;
}

function updatePreview() {
  try {
    const quote = calculateQuote({ price: Number($('price').value), discountPercent: Number($('discount').value) });
    $('browser-total').textContent = currency(quote.total);
  } catch {
    $('browser-total').textContent = 'Kiểm tra dữ liệu nhập';
  }
}

function renderHistory() {
  const body = $('health-history');
  body.replaceChildren();
  for (const item of history) {
    const row = document.createElement('tr');
    row.className = item.ok ? 'row-good' : 'row-bad';
    const values = [timeLabel(item.at), item.httpStatus ?? 'Không kết nối', item.ok ? 'Hoạt động' : 'Có sự cố', item.releaseId ? item.releaseId.slice(0, 12) : 'Chưa xác nhận', `${Math.round(item.durationMs)} ms`];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    row.title = `${item.at} — ${item.releaseId || 'no release response'}`;
    body.append(row);
  }
}

async function refreshHealth() {
  if (checkingHealth) return;
  checkingHealth = true;
  $('refresh-health').disabled = true;
  const started = performance.now();
  let item;
  try {
    const response = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const data = await response.json();
    const ok = response.ok && data.status === 'ok';
    markRelease(data);
    item = { at: new Date().toISOString(), ok, httpStatus: response.status, releaseId: data.releaseId, durationMs: performance.now() - started };
    $('health-status').textContent = ok ? 'Đang hoạt động' : `Có sự cố · HTTP ${response.status}`;
    $('health-status').className = `health ${ok ? 'ok' : 'bad'}`;
  } catch {
    item = { at: new Date().toISOString(), ok: false, httpStatus: null, durationMs: performance.now() - started };
    $('health-status').textContent = 'Không kết nối được API';
    $('health-status').className = 'health bad';
  } finally {
    history.unshift(item);
    history.splice(6);
    renderHistory();
    $('checked-at').textContent = timeLabel(item.at);
    $('checked-at').title = item.at;
    checkingHealth = false;
    $('refresh-health').disabled = false;
  }
}

$('quote-form').addEventListener('submit', async event => {
  event.preventDefault();
  const payload = { price: Number($('price').value), discountPercent: Number($('discount').value) };
  $('calculate').disabled = true;
  $('calculate').textContent = 'Đang gọi API…';
  $('quote-message').textContent = 'Đang chờ Worker phản hồi.';
  $('server-total').textContent = '—';
  $('quote-release').textContent = '—';
  $('request-id').textContent = '—';
  $('quote-duration').textContent = '—';
  $('quote-http').textContent = 'Đang gọi';
  $('quote-http').className = 'http-status';
  const started = performance.now();
  try {
    const response = await fetch('/api/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store', signal: AbortSignal.timeout(10000) });
    const data = await response.json();
    const duration = performance.now() - started;
    const ok = response.ok && data.quote && Number.isFinite(data.quote.total);
    markRelease(data);
    $('quote-http').textContent = `HTTP ${response.status}`;
    $('quote-http').className = `http-status ${ok ? 'ok' : 'bad'}`;
    $('quote-json').textContent = JSON.stringify(data, null, 2);
    $('quote-release').textContent = data.releaseId || 'Chưa xác nhận';
    $('request-id').textContent = data.requestId || 'Không có';
    $('quote-duration').textContent = `${Math.round(duration)} ms`;
    document.querySelector('.result-panel').classList.toggle('failed', !ok);
    if (ok) {
      $('server-total').textContent = currency(data.quote.total);
      const preview = calculateQuote(payload);
      $('quote-message').textContent = preview.total === data.quote.total ? 'Worker đã trả kết quả. So sánh với quy tắc nghiệp vụ và kiểm tra tự động.' : 'Kết quả API khác ước tính của trình duyệt. Cần kiểm tra phiên bản code và bản phát hành.';
    } else {
      $('quote-message').textContent = data.error?.message || 'API chưa trả được kết quả hợp lệ.';
    }
  } catch (error) {
    $('quote-http').textContent = 'Lỗi kết nối';
    $('quote-http').className = 'http-status bad';
    $('quote-duration').textContent = `${Math.round(performance.now() - started)} ms`;
    $('quote-message').textContent = 'Không gọi được API. Kết quả ước tính phía trình duyệt không xác nhận dịch vụ đang hoạt động.';
    $('quote-json').textContent = JSON.stringify({ error: 'REQUEST_FAILED', detail: error.name }, null, 2);
    document.querySelector('.result-panel').classList.add('failed');
  } finally {
    $('calculate').disabled = false;
    $('calculate').textContent = 'Gọi API tính học phí';
    await refreshHealth();
  }
});

$('seminar-offer').addEventListener('click', () => {
  $('discount').value = '10';
  updatePreview();
});
$('price').addEventListener('input', updatePreview);
$('discount').addEventListener('input', updatePreview);
$('refresh-health').addEventListener('click', refreshHealth);
setInterval(() => { if ($('auto-monitor').checked && !document.hidden) refreshHealth(); }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && $('auto-monitor').checked) refreshHealth(); });
updatePreview();
refreshHealth();
