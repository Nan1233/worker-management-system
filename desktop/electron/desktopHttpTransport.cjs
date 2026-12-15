'use strict';

// Keep transport policy independent of Electron window and IPC lifecycle.
function createDesktopHttpTransport({ apiBaseUrl: API_BASE_URL, requestTimeoutMs: REQUEST_TIMEOUT_MS }) {
  async function fetchWithTimeout(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const acceptance = require('./task18Acceptance.cjs').getAcceptance();
      const response = acceptance ? await acceptance.request(url,{ ...options, signal: controller.signal }) : await fetch(url, { ...options, signal: controller.signal });
      // Keep the deadline active until the response body has arrived, not
      // merely until headers arrive. Preserve the Response interface.
      const bytes = response.body && ![204, 205, 304].includes(response.status) ? await response.arrayBuffer() : null;
      return new Response(bytes, { status: response.status, statusText: response.statusText, headers: response.headers });
    } catch (error) {
      if (error?.name === 'AbortError') {
        const timeoutError = new Error(`Máy chủ phản hồi quá ${Math.round(REQUEST_TIMEOUT_MS / 1000)} giây.`);
        timeoutError.code = 'API_TIMEOUT';
        throw timeoutError;
      }
      const networkError = new Error(
        `Không kết nối được backend KTC (${API_BASE_URL}). ` +
        'Kiểm tra Internet và trạng thái máy chủ rồi thử lại.'
      );
      networkError.code = 'API_FETCH_FAILED';
      networkError.cause = error;
      throw networkError;
    } finally {
      clearTimeout(timer);
    }
  }

  async function readApiError(response) {
    try {
      const type = response.headers.get('content-type') || '';
      if (type.includes('application/json')) {
        const data = await response.json();
        return data.message || data.error || JSON.stringify(data);
      }
      const text = (await response.text()).trim();
      if (!text) return `HTTP ${response.status}`;
      if (/<html|<!doctype/i.test(text)) return `HTTP ${response.status} - dịch vụ Render tạm thời không khả dụng.`;
      return text.length > 500 ? `${text.slice(0, 500)}…` : text;
    } catch {
      return `HTTP ${response.status}`;
    }
  }

  return { fetchWithTimeout, readApiError };
}

function parseDownloadFileName(response, fallback) {
  const value = response.headers.get('content-disposition') || '';
  const utf8 = value.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const normal = value.match(/filename="?([^";]+)"?/i)?.[1];
  const encoded = utf8 || normal;
  if (!encoded) return fallback;
  try { return decodeURIComponent(encoded); } catch { return encoded; }
}

module.exports = { createDesktopHttpTransport, parseDownloadFileName };
