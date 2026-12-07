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
export const buildStaticEmv = ({ nmid, merchantName, city, mcc, acquirerDomain = 'ID.CO.QRIS.WWW', postalCode }) => {
  if (!nmid || !mcc) throw new Error('nmid dan mcc wajib');
  const merchantAccount = tlv('00', acquirerDomain) + tlv('01', nmid);
  let payload =
    tlv('00', '01') +
    tlv('01', '11') +
    tlv('26', merchantAccount) +
    tlv('52', mcc) +
    tlv('53', '360') +
    tlv('58', 'ID') +
    tlv('59', String(merchantName || '').slice(0, 25)) +
    tlv('60', String(city || '').slice(0, 15));
  if (postalCode) payload += tlv('61', postalCode);
  payload += '6304'; // tag 63 + panjang 04; CRC dihitung termasuk "6304"
  return payload + crc16ccitt(payload);
};
