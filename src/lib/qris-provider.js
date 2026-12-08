import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { hmacSha512, minifyBody, sha256Hex } from '../utils/snap-signature.js';

/**
 * Klien inquiry ke penyedia QRIS / simulator: SNAP qr-mpm-query (POS-14, QR-03, QR-06).
 *
 * ASUMSI (selaraskan dengan dokumen simulator): POST {QRIS_PROVIDER_BASE_URL}/snap/v1.0/qr/qr-mpm-query
 *   headers : X-TIMESTAMP, X-PARTNER-ID (SNAP_CLIENT_ID), X-EXTERNAL-ID, X-SIGNATURE =
 *             base64(HMAC-SHA512(QRIS_WEBHOOK_SECRET, `POST:${path}::${hex(sha256(body))}:${timestamp}`))
 *   body    : { originalPartnerReferenceNo, originalReferenceNo, serviceCode: '47' }
 *   respons : { responseCode: '2004700', latestTransactionStatus: '00', paidTime, amount: { value, currency } }
 */

export const INQUIRY_PATH = '/snap/v1.0/qr/qr-mpm-query';

export class ProviderError extends Error {
  /** @param {'NOT_CONFIGURED'|'TIMEOUT'|'UPSTREAM'} kind */
  constructor(kind, message) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
  }
}

export const isProviderConfigured = () => Boolean(env.qris.providerBaseUrl);

/**
 * @returns {Promise<{ status: string, paidTime: string|null, amountValue: string|null, raw: object }>}
 *   status = latestTransactionStatus ('00' = lunas).
 */
export const inquiryPayment = async ({ partnerReferenceNo, referenceNo }) => {
  if (!isProviderConfigured()) throw new ProviderError('NOT_CONFIGURED', 'Penyedia QRIS belum dikonfigurasi');

  const body = {
    originalPartnerReferenceNo: partnerReferenceNo ?? '',
    originalReferenceNo: referenceNo ?? '',
    serviceCode: '47',
  };
  const timestamp = new Date().toISOString();
  const signature = env.qris.webhookSecret
    ? hmacSha512(env.qris.webhookSecret, `POST:${INQUIRY_PATH}::${sha256Hex(minifyBody(body))}:${timestamp}`)
    : '';

  let res;
  try {
    res = await fetch(`${env.qris.providerBaseUrl}${INQUIRY_PATH}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TIMESTAMP': timestamp,
        'X-PARTNER-ID': env.qris.snapClientId ?? '',
        'X-EXTERNAL-ID': randomUUID().replaceAll('-', ''),
        'X-SIGNATURE': signature,
      },
      body: minifyBody(body),
      signal: AbortSignal.timeout(env.qris.providerTimeoutMs),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new ProviderError('TIMEOUT', 'Penyedia QRIS tidak merespons');
    }
    throw new ProviderError('UPSTREAM', `Penyedia QRIS tidak dapat dihubungi: ${err.message}`);
  }

  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload || !String(payload.responseCode ?? '').startsWith('200')) {
    throw new ProviderError('UPSTREAM', `Inquiry ditolak penyedia (${res.status} ${payload?.responseCode ?? ''})`);
  }
  return {
    status: String(payload.latestTransactionStatus ?? ''),
    paidTime: payload.paidTime ?? null,
    amountValue: payload.amount?.value ?? null,
    raw: payload,
  };
};
