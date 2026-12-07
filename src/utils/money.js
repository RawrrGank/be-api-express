// Uang: rupiah selalu BILANGAN BULAT; pembulatan setengah-ke-atas (BC-15).

/** Bulatkan ke rupiah terdekat, setengah ke atas (menuju +∞). */
export const roundRupiah = (value) => {
  if (!Number.isFinite(value)) throw new TypeError('value harus angka berhingga');
  return Math.floor(value + 0.5);
};

/** Persentase dari nominal, dibulatkan ke rupiah (mis. MDR). `percent` dalam satuan persen (0.7 = 0,7%). */
export const percentOfRupiah = (amount, percent) => roundRupiah((amount * percent) / 100);

/** Validasi nominal rupiah: bilangan bulat dalam [min, max] (BC-37). */
export const isValidRupiah = (value, { min = 1, max = 10_000_000 } = {}) =>
  Number.isInteger(value) && value >= min && value <= max;

/** Parse nominal SNAP "10000.00" (IDR, 2 desimal) → rupiah bulat (QR-05, BC-15). */
export const parseSnapAmount = (str) => {
  if (typeof str !== 'string' || !/^\d+(\.\d{1,2})?$/.test(str)) {
    throw new TypeError(`amount SNAP tidak valid: ${str}`);
  }
  return roundRupiah(Number(str));
};
