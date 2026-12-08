// QRIS EMVCo: TLV + CRC16-CCITT (QR-01). Simulasi — struktur plausible, bukan PAN nyata.

/** CRC16-CCITT (poly 0x1021, init 0xFFFF, tanpa refleksi) → 4 hex uppercase. */
export const crc16ccitt = (str) => {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
};

/** TLV: tag(2) + panjang(2, zero-pad) + value. */
export const tlv = (tag, value) => {
  const v = String(value);
  return `${tag}${String(v.length).padStart(2, '0')}${v}`;
};

/**
 * Bangun payload QRIS statis EMVCo (BC-10). Tag: 00 versi, 01 metode (11=statis),
 * 26 merchant account (00 acquirer, 01 NMID), 52 MCC, 53 mata uang (360=IDR),
 * 58 negara (ID), 59 nama (≤25), 60 kota (≤15), 61 kode pos (opsional), 63 CRC.
 */
const buildEmv = ({ nmid, merchantName, city, mcc, acquirerDomain = 'ID.CO.QRIS.WWW', postalCode, amount, billNumber }) => {
  if (!nmid || !mcc) throw new Error('nmid dan mcc wajib');
  const dynamic = amount !== undefined;
  const merchantAccount = tlv('00', acquirerDomain) + tlv('01', nmid);
  let payload =
    tlv('00', '01') +
    tlv('01', dynamic ? '12' : '11') +
    tlv('26', merchantAccount) +
    tlv('52', mcc) +
    tlv('53', '360');
  if (dynamic) payload += tlv('54', String(amount));
  payload +=
    tlv('58', 'ID') +
    tlv('59', String(merchantName || '').slice(0, 25)) +
    tlv('60', String(city || '').slice(0, 15));
  if (postalCode) payload += tlv('61', postalCode);
  if (billNumber) payload += tlv('62', tlv('01', billNumber));
  payload += '6304'; // tag 63 + panjang 04; CRC dihitung termasuk "6304"
  return payload + crc16ccitt(payload);
};

export const buildStaticEmv = (opts) => buildEmv({ ...opts, amount: undefined, billNumber: undefined });

/**
 * QRIS dinamis (QR-03): tag 01 = 12 (sekali pakai), tag 54 = nominal rupiah bulat,
 * tag 62 sub-tag 01 = nomor tagihan = partnerReferenceNo (BC-36, maks 25 karakter).
 */
export const buildDynamicEmv = ({ amount, partnerReferenceNo, ...opts }) => {
  if (!Number.isInteger(amount) || amount < 1) throw new Error('amount harus rupiah bulat ≥ 1');
  if (!partnerReferenceNo || partnerReferenceNo.length > 25) throw new Error('partnerReferenceNo wajib (≤25)');
  return buildEmv({ ...opts, amount, billNumber: partnerReferenceNo });
};

/** Pecah payload TLV satu tingkat → { tag: value } (untuk uji & debugging). */
export const parseTlv = (payload) => {
  const out = {};
  for (let i = 0; i < payload.length; ) {
    const tag = payload.slice(i, i + 2);
    const len = Number(payload.slice(i + 2, i + 4));
    out[tag] = payload.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return out;
};
