import { toJakartaIso } from '../../utils/datetime.js';

// Mengubah data dari repository menjadi bentuk respons sesuai kontrak.
// Jangan pernah mengirim objek dari repository langsung ke klien (ada passwordHash dll.).

/** components.schemas.UserProfile */
export const toUserProfile = (user) => ({
  id: user.id,
  role: user.role,
  merchantId: user.merchantId ?? null,
  name: user.name,
  email: user.email ?? null,
  phone: user.phone ?? null,
  username: user.username ?? null,
  isVerified: user.isVerified,
  isActive: user.isActive,
  mustChangePassword: user.mustChangePassword,
  lastLoginAt: user.lastLoginAt ? toJakartaIso(user.lastLoginAt) : null,
  outletId: user.role === 'CASHIER' ? user.outletId ?? null : null,
  outlet:
    user.role === 'CASHIER' && user.outletId
      ? { id: user.outletId, code: user.outletCode, name: user.outletName }
      : null,
});

/** components.schemas.TokenPair */
export const toTokenPair = ({ accessToken, refreshToken, expiresIn }) => ({
  accessToken,
  refreshToken,
  tokenType: 'Bearer',
  expiresIn,
});

/** components.schemas.AuthSession */
export const toAuthSession = (user, tokens) => ({ user: toUserProfile(user), tokens: toTokenPair(tokens) });
