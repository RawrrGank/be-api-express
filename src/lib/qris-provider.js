import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { hmacSha512, minifyBody, sha256Hex } from '../utils/snap-signature.js';

/**
 * Klien panggilan keluar ke penyedia QRIS / simulator (SNAP BI). Dua pola:
 *  - MPM inquiry  qr-mpm-query  (POS-14, QR-03, QR-06): cek status QR yang merchant tampilkan.
 *  - CPM payment  qr-cpm-payment + qr-cpm-query (QR-16): kirim QR pelanggan hasil scan, hasil sinkron.
 *
 * ASUMSI (selaraskan dengan dokumen simulator): POST {QRIS_PROVIDER_BASE_URL}{path}
 *   headers : X-TIMESTAMP, X-PARTNER-ID (SNAP_CLIENT_ID), X-EXTERNAL-ID, X-SIGNATURE =
 *             base64(HMAC-SHA512(QRIS_WEBHOOK_SECRET, `POST:${path}::${hex(sha256(body))}:${timestamp}`))
 *   respons : { responseCode: '200....', latestTransactionStatus: '00'|'03'|'06', referenceNo, paidTime,
 *               amount: { value, currency }, additionalInfo: { issuerName, issuerRrn } }
 *   Kontrak: penyedia selalu balas HTTP 200 + responseCode 200xx; penolakan (saldo kurang dll) = status '06'.
 *   Query atas transaksi yang tidak pernah diterima penyedia = responseCode 404xx01 (simulator: 404xx00).
 */

export const INQUIRY_PATH = '/snap/v1.0/qr/qr-mpm-query';
export const CPM_PAYMENT_PATH = '/snap/v1.0/qr/qr-cpm-payment';
export const CPM_QUERY_PATH = '/snap/v1.0/qr/qr-cpm-query';

export class ProviderError extends Error {
  /** @param {'NOT_CONFIGURED'|'TIMEOUT'|'UPSTREAM'|'NOT_FOUND'} kind */
  constructor(kind, message) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
  }
}

export const isProviderConfigured = () => Boolean(env.qris.providerBaseUrl);

/** POST ber-tanda-tangan SNAP ke penyedia; melempar ProviderError pada timeout/upstream/responseCode non-200. */
const postSnap = async (path, body) => {
  if (!isProviderConfigured()) throw new ProviderError('NOT_CONFIGURED', 'Penyedia QRIS belum dikonfigurasi');
  const timestamp = new Date().toISOString();
  const signature = env.qris.webhookSecret
    ? hmacSha512(env.qris.webhookSecret, `POST:${path}::${sha256Hex(minifyBody(body))}:${timestamp}`)
    : '';

  let res;
  try {
    res = await fetch(`${env.qris.providerBaseUrl}${path}`, {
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
  const responseCode = String(payload?.responseCode ?? '');
  if (!res.ok || !responseCode.startsWith('200')) {
    throw new ProviderError(/^404\d{2}0[01]$/.test(responseCode) ? 'NOT_FOUND' : 'UPSTREAM', `Permintaan ditolak penyedia (${res.status} ${responseCode})`);
  }
  return payload;
};

/** latestTransactionStatus + data penyelesaian dari respons SNAP. */
const toProviderResult = (payload) => ({
  status: String(payload.latestTransactionStatus ?? ''),
  referenceNo: payload.referenceNo ?? payload.originalReferenceNo ?? null,
  paidTime: payload.paidTime ?? null,
  amountValue: payload.amount?.value ?? null,
  issuerName: payload.additionalInfo?.issuerName ?? null,
  issuerRrn: payload.additionalInfo?.issuerRrn ?? null,
  raw: payload,
});

/**
 * @returns {Promise<{ status: string, paidTime: string|null, amountValue: string|null, raw: object }>}
 *   status = latestTransactionStatus ('00' = lunas).
 */
export const inquiryPayment = async ({ partnerReferenceNo, referenceNo }) => {
  const payload = await postSnap(INQUIRY_PATH, {
    originalPartnerReferenceNo: partnerReferenceNo ?? '',
    originalReferenceNo: referenceNo ?? '',
    serviceCode: '47',
  });
  return {
    status: String(payload.latestTransactionStatus ?? ''),
    paidTime: payload.paidTime ?? null,
    amountValue: payload.amount?.value ?? null,
    raw: payload,
  };
};

/** QR-16: kirim QR pelanggan hasil scan (CPM, Service Code 60). Hasil sinkron '00'/'03'/'06'. */
export const cpmPayment = async ({ partnerReferenceNo, qrContent, amount, merchantId }) => {
  const payload = await postSnap(CPM_PAYMENT_PATH, {
    partnerReferenceNo,
    qrContent, // kredensial sekali pakai — hanya diteruskan, tidak pernah dipersist
    amount: { value: `${amount}.00`, currency: 'IDR' },
    merchantId: merchantId ?? '',
  });
  return toProviderResult(payload);
};

/** QR-16: cek status transaksi CPM yang pending (03) untuk penyelesaian akhir. */
export const cpmQuery = async ({ partnerReferenceNo, referenceNo }) => {
  const payload = await postSnap(CPM_QUERY_PATH, {
    originalPartnerReferenceNo: partnerReferenceNo ?? '',
    originalReferenceNo: referenceNo ?? '',
    serviceCode: '60',
  });
  return toProviderResult(payload);
};
