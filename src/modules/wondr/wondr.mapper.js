import { toJakartaIso } from '../../utils/datetime.js';
import { decryptField, maskEncrypted } from '../../utils/sensitive.js';

const iso = (v) => (v ? toJakartaIso(v) : null);

/** components.schemas.SimAccount — tampilan nasabah pemilik: nomor rekening utuh (BC-46). */
export const toSimAccount = (a) => ({
  id: a.id,
  accountNumber: decryptField(a.accountNoEnc),
  holderName: a.holderName,
  balance: a.balance,
  status: a.status,
  createdAt: iso(a.createdAt),
});

/** components.schemas.SimAccountListItem */
export const toSimAccountListItem = (a) => ({
  id: a.id,
  userId: a.userId,
  accountNumber: decryptField(a.accountNoEnc),
  holderName: a.holderName,
  username: a.username,
  phone: a.phone ?? null,
  nik: a.nikEnc ? maskEncrypted(a.nikEnc) : null,
  balance: a.balance,
  status: a.status,
  merchantName: a.merchantName ?? null,
  usedBy: a.usedBy ?? [],
  createdAt: iso(a.createdAt),
});

/** components.schemas.SimAccountAdmin */
export const toSimAccountAdmin = (a) => ({
  id: a.id,
  userId: a.userId,
  accountNumber: decryptField(a.accountNoEnc),
  holderName: a.holderName,
  username: a.username,
  phone: a.phone ?? null,
  nik: a.nikEnc ? maskEncrypted(a.nikEnc) : null, // selalu termasking (BC-32)
  address: a.address ?? null,
  balance: a.balance,
  status: a.status,
  mustChangePassword: a.mustChangePassword,
  merchant: a.merchantId
    ? { id: a.merchantId, businessName: a.merchantName, merchantCode: a.merchantCode ?? null, status: a.merchantStatus }
    : null,
  usedBy: a.usedBy ?? [],
  lastLoginAt: iso(a.lastLoginAt),
  createdAt: iso(a.createdAt),
  updatedAt: iso(a.updatedAt),
});

/** components.schemas.SimAccountMutation */
export const toSimMutation = (m) => ({
  id: m.id,
  type: m.type,
  amount: m.amount,
  balanceAfter: m.balanceAfter,
  description: m.description ?? null,
  settlementId: m.settlementId ?? null,
  merchantName: m.merchantName ?? null,
  outletName: m.outletName ?? null,
  periodStart: iso(m.periodStart),
  periodEnd: iso(m.periodEnd),
  createdAt: iso(m.createdAt),
});

export const toNasabahListItem = (user) => ({
  userId: user.userId,
  name: user.name,
  username: user.username,
  nik: user.nikEnc ? maskEncrypted(user.nikEnc) : null,
  phone: user.phone ?? null,
  isActive: user.isActive,
  accountCount: user.accountCount,
  createdAt: iso(user.createdAt),
});

export const toNasabah = (user, accounts) => ({
  userId: user.userId,
  name: user.name,
  username: user.username,
  nik: user.nikEnc ? maskEncrypted(user.nikEnc) : null,
  address: user.address ?? null,
  phone: user.phone ?? null,
  isActive: user.isActive,
  mustChangePassword: user.mustChangePassword,
  lastLoginAt: iso(user.lastLoginAt),
  accounts: accounts.map((a) => ({
    id: a.id,
    accountNumber: decryptField(a.accountNoEnc),
    balance: a.balance,
    status: a.status,
    usedBy: a.usedBy ?? [],
    createdAt: iso(a.createdAt),
  })),
  createdAt: iso(user.createdAt),
  updatedAt: iso(user.updatedAt),
});

/** "Rina Lestari" → "RI*** LE*****" (2 huruf awal tiap kata, sisanya *), untuk respons publik ONB-13. */
export const maskHolderName = (name) =>
  String(name ?? '')
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length <= 2 ? `${w[0]}*` : `${w.slice(0, 2)}${'*'.repeat(w.length - 2)}`))
    .join(' ');
