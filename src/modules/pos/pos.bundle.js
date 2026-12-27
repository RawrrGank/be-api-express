// Logika murni paket produk / bundle (PRD-12, BC-54 sampai BC-56). Tanpa I/O agar mudah diuji unit.
import { ProductType } from '../../constants/enums.js';

export const isBundle = (product) => product?.productType === ProductType.BUNDLE;

/**
 * Stok paket turunan dari komponennya (BC-54): pembulatan ke bawah dari nilai terkecil (stok ÷ qty per paket).
 * Komponen "tanpa stok" diabaikan; bila semua komponen tanpa stok, paket juga tanpa stok (stockCurrent 0).
 * @param {{ unlimitedStock: boolean, stockCurrent: number, quantity: number }[]} components
 */
export const bundleStock = (components) => {
  const limited = components.filter((c) => !c.unlimitedStock);
  if (!components.length) return { unlimitedStock: false, stockCurrent: 0 };
  if (!limited.length) return { unlimitedStock: true, stockCurrent: 0 };
  const stockCurrent = Math.min(...limited.map((c) => Math.floor(Math.max(0, Number(c.stockCurrent ?? 0)) / Number(c.quantity))));
  return { unlimitedStock: false, stockCurrent };
};

/** Harga modal paket = Σ(harga modal komponen × qty per paket); null bila ada komponen tanpa harga modal. */
export const bundleCostPrice = (components) => {
  if (!components.length || components.some((c) => c.costPrice == null)) return null;
  return components.reduce((sum, c) => sum + Number(c.costPrice) * Number(c.quantity), 0);
};

/**
 * Alokasi pendapatan paket ke komponen (BC-56): proporsional terhadap harga jual satuan × qty, dibulatkan ke bawah,
 * sisa pembulatan ke komponen berbobot terbesar (seri → yang pertama), sehingga Σ alokasi = `total` persis.
 * Bila semua harga 0, bobot = qty. BigInt dipakai agar total × bobot tidak melewati batas Number.
 * @param {number} total pendapatan baris paket (harga paket × qty paket)
 * @param {{ sellPrice: number, quantity: number }[]} components quantity = qty total komponen di baris itu
 * @returns {number[]} alokasi per komponen, urutan sama dengan input
 */
export const allocateBundleRevenue = (total, components) => {
  if (!components.length) return [];
  let weights = components.map((c) => BigInt(Math.max(0, Number(c.sellPrice))) * BigInt(Number(c.quantity)));
  if (weights.every((w) => w === 0n)) weights = components.map((c) => BigInt(Number(c.quantity)));
  const sum = weights.reduce((a, b) => a + b, 0n);
  const bigTotal = BigInt(total);
  if (sum === 0n) {
    const result = components.map(() => 0);
    result[0] = total;
    return result;
  }
  const result = weights.map((w) => (bigTotal * w) / sum);
  const remainder = bigTotal - result.reduce((a, b) => a + b, 0n);
  let largest = 0;
  weights.forEach((w, i) => {
    if (w > weights[largest]) largest = i;
  });
  result[largest] += remainder;
  return result.map(Number);
};

/**
 * Pecah keranjang menjadi kebutuhan stok per produk SINGLE (BC-54). Produk satuan & komponen paket yang sama dijumlah.
 * @param {{ productId: string, quantity: number }[]} items
 * @param {Map<string, object>} productMap produk yang dikunci (paket + komponen + produk satuan)
 * @param {Map<string, { componentId: string, quantity: number }[]>} componentsByBundle
 * @returns {{ qtyMap: Map<string, number>, viaBundle: Map<string, Map<string, number>> }}
 *   viaBundle: productId komponen → (nama paket → qty komponen dari paket itu), untuk catatan riwayat stok.
 */
export const expandCartStock = (items, productMap, componentsByBundle) => {
  const qtyMap = new Map();
  const viaBundle = new Map();
  const add = (productId, qty) => qtyMap.set(productId, (qtyMap.get(productId) ?? 0) + qty);
  for (const item of items) {
    const product = productMap.get(item.productId);
    if (!isBundle(product)) {
      add(item.productId, item.quantity);
      continue;
    }
    for (const component of componentsByBundle.get(item.productId) ?? []) {
      const qty = item.quantity * component.quantity;
      add(component.componentId, qty);
      const notes = viaBundle.get(component.componentId) ?? new Map();
      notes.set(product.name, (notes.get(product.name) ?? 0) + qty);
      viaBundle.set(component.componentId, notes);
    }
  }
  return { qtyMap, viaBundle };
};

/** Catatan riwayat stok SALE untuk produk yang (sebagian) terjual lewat paket; null bila tidak ada. */
export const viaBundleNote = (notes) => {
  if (!notes?.size) return null;
  const parts = [...notes.entries()].map(([name, qty]) => `${name} ×${qty}`);
  return `Termasuk via paket: ${parts.join(', ')}`.slice(0, 500);
};

/** Bandingkan dua komposisi (Map bundleId → [{componentId, quantity}]) — dipakai cek perubahan saat checkout. */
export const sameComposition = (a, b) => {
  if (a.size !== b.size) return false;
  const key = (list) => list.map((c) => `${c.componentId}:${c.quantity}`).sort().join('|');
  for (const [bundleId, list] of a) {
    if (!b.has(bundleId) || key(list) !== key(b.get(bundleId))) return false;
  }
  return true;
};
