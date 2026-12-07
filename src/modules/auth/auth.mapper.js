import { toJakartaIso } from '../../utils/datetime.js';

// Mengubah data mentah (baris DB) menjadi bentuk respons sesuai kontrak.
// Jangan pernah mengirim objek dari repository langsung ke klien (ada passwordHash dll.).

export const toUserProfile = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  role: user.role,
  isVerified: user.isVerified,
  isActive: user.isActive,
  merchantId: user.merchantId ?? null,
  merchantName: user.merchantName ?? null, // TODO: join tabel merchant
  merchantStatus: user.merchantStatus ?? null,
  latestApplication: null, // TODO: ambil pengajuan terbaru untuk OWNER
  lastLoginAt: user.lastLoginAt ? toJakartaIso(user.lastLoginAt) : null,
});

// a***@example.com
export const maskEmail = (email) => {
  const [local, domain] = email.split('@');
  return `${local[0]}${'*'.repeat(Math.max(local.length - 1, 2))}@${domain}`;
};
