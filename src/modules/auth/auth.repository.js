/**
 * Akses data pengguna untuk modul auth.
 *
 * SEMENTARA: disimpan di memori agar contoh bisa dijalankan tanpa database.
 * Ganti isi fungsi-fungsi ini dengan query Oracle (tabel pengguna) tanpa mengubah
 * nama dan bentuk kembaliannya, sehingga service tidak perlu ikut berubah.
 * Repository hanya mengakses data; aturan bisnis ada di service.
 */

const users = new Map();
let nextId = 1;

export const findByEmail = async (email) =>
  [...users.values()].find((u) => u.email === email) ?? null;

export const findByPhone = async (phone) =>
  [...users.values()].find((u) => u.phone === phone) ?? null;

// Login bisa memakai email atau nomor HP.
export const findByIdentifier = async (identifier) =>
  [...users.values()].find((u) => u.email === identifier.toLowerCase() || u.phone === identifier) ?? null;

export const create = async (data) => {
  const now = new Date();
  const user = {
    id: nextId++,
    merchantId: null,
    isVerified: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
    ...data,
  };
  users.set(user.id, user);
  return user;
};

export const update = async (id, changes) => {
  const user = users.get(id);
  if (!user) return null;
  Object.assign(user, changes, { updatedAt: new Date() });
  return user;
};
