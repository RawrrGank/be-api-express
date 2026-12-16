import { randomInt, randomUUID } from 'node:crypto';
import { BankAccountCheckStatus, SimAccountStatus, SimMutationType } from '../../constants/enums.js';
import { ErrorCode, FieldErrorCode } from '../../constants/error-codes.js';
import { withTransaction } from '../../lib/oracle.js';
import { RevokeReason } from '../../lib/session-revocation.js';
import { AppError } from '../../utils/app-error.js';
import { wibDateRange } from '../../utils/datetime.js';
import { toOffset } from '../../utils/pagination.js';
import { hashPassword } from '../../utils/password.js';
import { accountNoHash, encryptField, nikHash } from '../../utils/sensitive.js';
import { isUniqueViolation } from '../../utils/sql.js';
import * as authService from '../auth/auth.service.js';
import { normalizeName } from '../onboarding/onboarding.constants.js';
import { maskHolderName, toSimAccount, toSimAccountAdmin, toSimAccountListItem, toSimMutation } from './wondr.mapper.js';
import * as repo from './wondr.repository.js';

/**
 * Rekening simulasi wondr (PRD 3.14): dikelola SUPER_ADMIN (SIM-01..03), dilihat NASABAH (SIM-04),
 * dipakai onboarding sebagai rekening pencairan (ONB-12) dan dikredit settlement (STL-02).
 */

const notFound = () => AppError.notFound('Rekening simulasi tidak ditemukan');
const usernameTaken = () => AppError.conflict(ErrorCode.USERNAME_ALREADY_USED, 'Username sudah dipakai');
const accountNumberTaken = () => AppError.conflict(ErrorCode.ACCOUNT_NUMBER_ALREADY_USED, 'Nomor rekening sudah terdaftar');
const nikTaken = () => AppError.conflict(ErrorCode.NIK_ALREADY_USED, 'NIK sudah terdaftar pada nasabah lain');

/** Nomor rekening simulasi 10 digit (digit pertama bukan 0). */
export const generateAccountNumber = () =>
  `${randomInt(1, 10)}${Array.from({ length: 9 }, () => randomInt(10)).join('')}`;

const MAX_GENERATE_ATTEMPTS = 5;

// ---------------- Admin (SUPER_ADMIN) ----------------

/**
 * POST /backoffice/sim-accounts (SIM-01): akun NASABAH + rekening (+ mutasi saldo awal) dalam satu transaksi.
 * NIK & alamat KTP disimpan agar onboarding OWNER terisi otomatis dari rekening ini (ONB-12).
 */
export const createAccount = async (
  actorId,
  { name, username, password, accountNumber, phone, nik, address, initialBalance = 0 },
) => {
  const hashedNik = nikHash(nik);
  if (await repo.usernameExists(username)) throw usernameTaken();
  if (accountNumber && (await repo.accountHashExists(accountNoHash(accountNumber)))) throw accountNumberTaken();
  if (await repo.nikHashExists(hashedNik)) throw nikTaken();

  const passwordHash = await hashPassword(password);
  for (let attempt = 1; ; attempt += 1) {
    const number = accountNumber ?? generateAccountNumber();
    const userId = randomUUID();
    const accountId = randomUUID();
    try {
      await withTransaction(async (conn) => {
        await repo.insertNasabahUser({ id: userId, name, username, passwordHash }, conn);
        await repo.insertAccount(
          {
            id: accountId,
            userId,
            accountNoEnc: encryptField(number),
            accountNoHash: accountNoHash(number),
            holderName: name,
            phone: phone ?? null,
            nikEnc: encryptField(nik),
            nikHash: hashedNik,
            address,
            balance: initialBalance,
            createdBy: actorId,
          },
          conn,
        );
        // M9: catat identitas orang di nasabah_profiles (ONB-12/13 akan membacanya dari sini).
        await repo.insertNasabahProfile(
          { userId, nikEnc: encryptField(nik), nikHash: hashedNik, address, phone: phone ?? null },
          conn,
        );
        if (initialBalance > 0) {
          await repo.insertMutation(
            {
              id: randomUUID(),
              accountId,
              type: SimMutationType.OPENING_BALANCE,
              amount: initialBalance,
              balanceAfter: initialBalance,
              description: 'Saldo awal rekening simulasi',
            },
            conn,
          );
        }
      });
      return toSimAccountAdmin(await repo.findAccountById(accountId));
    } catch (err) {
      if (isUniqueViolation(err, 'UX_USERS_USERNAME')) throw usernameTaken();
      if (isUniqueViolation(err, 'UX_SIM_ACCOUNTS_NIK') || isUniqueViolation(err, 'UX_NASABAH_PROFILES_NIK')) {
        throw nikTaken();
      }
      if (isUniqueViolation(err, 'UX_SIM_ACCOUNTS_HASH')) {
        if (!accountNumber && attempt < MAX_GENERATE_ATTEMPTS) continue; // tabrakan nomor acak → ulangi
        throw accountNumberTaken();
      }
      throw err;
    }
  }
};

/**
 * GET /backoffice/sim-accounts (SIM-02). `q` angka 10 digit juga dicocokkan ke nomor rekening, 16 digit ke NIK
 * (keduanya lewat hash).
 */
export const listAccounts = async ({ q, status, page, size }) => {
  const qHash = q && /^[0-9]{10}$/.test(q) ? accountNoHash(q) : null;
  const qNikHash = q && /^[0-9]{16}$/.test(q) ? nikHash(q) : null;
  const { items, total } = await repo.listAccounts({ q, qHash, qNikHash, status, ...toOffset({ page, size }) });
  return { items: items.map(toSimAccountListItem), pageInfo: { page, size, total } };
};

const requireAccount = async (accountId, conn, opts) => {
  const account = await repo.findAccountById(accountId, conn, opts);
  if (!account) throw notFound();
  return account;
};

export const getAccount = async (accountId) => toSimAccountAdmin(await requireAccount(accountId));

/**
 * PATCH /backoffice/sim-accounts/{id} (SIM-03). Nama & NIK hanya bisa diubah selama belum dipakai merchant
 * (identitas pemegang = identitas pemilik merchant, BC-03). INACTIVE → login nasabah dinonaktifkan & sesinya dicabut.
 */
export const updateAccount = async (accountId, { name, phone, nik, address, status }) => {
  const hashedNik = nik === undefined ? undefined : nikHash(nik);
  const account = await withTransaction(async (conn) => {
    const current = await requireAccount(accountId, conn, { forUpdate: true });
    const renaming = name !== undefined && name !== current.holderName;
    const changingNik = hashedNik !== undefined && hashedNik !== current.nikHash;
    if ((renaming || changingNik) && current.merchantId) {
      throw AppError.conflict(
        ErrorCode.CONFLICT,
        `${renaming ? 'Nama' : 'NIK'} tidak bisa diubah karena rekening sudah dipakai merchant sebagai rekening pencairan (BC-03)`,
      );
    }
    if (changingNik && (await repo.nikHashExists(hashedNik, accountId, conn))) throw nikTaken();
    const statusChanged = status !== undefined && status !== current.status;
    try {
      await repo.updateAccount(
        accountId,
        {
          holderName: renaming ? name : undefined,
          phone,
          nikEnc: changingNik ? encryptField(nik) : undefined,
          nikHash: changingNik ? hashedNik : undefined,
          address,
          status: statusChanged ? status : undefined,
        },
        conn,
      );
    } catch (err) {
      if (isUniqueViolation(err, 'UX_SIM_ACCOUNTS_NIK')) throw nikTaken();
      throw err;
    }
    await repo.updateNasabahUser(
      current.userId,
      {
        name: renaming ? name : undefined,
        isActive: statusChanged ? status === SimAccountStatus.ACTIVE : undefined,
      },
      conn,
    );
    return current;
  });

  if (status === SimAccountStatus.INACTIVE && account.status !== SimAccountStatus.INACTIVE) {
    await authService.revokeAllSessions(account.userId, RevokeReason.ACCOUNT_DISABLED);
  }
  return toSimAccountAdmin(await repo.findAccountById(accountId));
};

/** POST /backoffice/sim-accounts/{id}/reset-password (SIM-03): wajib ganti saat login berikutnya; sesi dicabut. */
export const resetPassword = async (accountId, { newPassword }) => {
  const account = await requireAccount(accountId);
  await authService.setPasswordByAdmin(account.userId, await hashPassword(newPassword));
};

/** GET /backoffice/sim-accounts/{id}/mutations (SIM-02). */
export const listAccountMutations = async (accountId, { dateFrom, dateTo, page, size }) => {
  await requireAccount(accountId);
  const { items, total } = await repo.listMutations({
    accountId,
    ...wibDateRange({ dateFrom, dateTo }),
    ...toOffset({ page, size }),
  });
  return { items: items.map(toSimMutation), pageInfo: { page, size, total } };
};

// ---------------- Nasabah (SIM-04) ----------------

const requireMyAccount = async (authUser) => {
  const account = await repo.findAccountByUserId(authUser.userId);
  if (!account) throw notFound();
  return account;
};

/** GET /wondr/account */
export const getMyAccount = async (authUser) => toSimAccount(await requireMyAccount(authUser));

/** GET /wondr/account/mutations */
export const listMyMutations = async (authUser, { dateFrom, dateTo, page, size }) => {
  const account = await requireMyAccount(authUser);
  const { items, total } = await repo.listMutations({
    accountId: account.id,
    ...wibDateRange({ dateFrom, dateTo }),
    ...toOffset({ page, size }),
  });
  return { items: items.map(toSimMutation), pageInfo: { page, size, total } };
};

// ---------------- Cek rekening sebelum registrasi (ONB-13) ----------------

/**
 * POST /onboarding/bank-account/check — publik. Respons sengaja minimal: nama pemegang (termasking) hanya bila
 * rekening VALID dan nomor HP tidak terbukti beda. Validasi final tetap ONB-12 (simpan, submit, APPROVE).
 */
export const checkBankAccount = async ({ accountNumber, phone }) => {
  const account = await repo.findAccountByHash(accountNoHash(accountNumber));
  if (!account || account.status !== SimAccountStatus.ACTIVE) {
    return { status: BankAccountCheckStatus.NOT_FOUND, phoneMatches: null, holderNameMasked: null };
  }
  if (account.merchantId) {
    return { status: BankAccountCheckStatus.ALREADY_LINKED, phoneMatches: null, holderNameMasked: null };
  }
  const phoneMatches = account.phone ? account.phone === phone : null;
  return {
    status: BankAccountCheckStatus.VALID,
    phoneMatches,
    holderNameMasked: phoneMatches === false ? null : maskHolderName(account.holderName),
  };
};

// ---------------- Antarmuka untuk onboarding & backoffice (ONB-12) ----------------

/**
 * Pastikan nomor rekening adalah rekening simulasi yang terdaftar, ACTIVE, dan belum dipakai merchant lain.
 * `holderName` diisi → nama pemegang wajib sama (BC-03). `ownerNikHash` diisi & rekening punya NIK → NIK wajib sama.
 * `conn`+`forUpdate` dipakai saat APPROVE (QR-01) agar rekening tidak berubah/ditautkan merchant lain di tengah transaksi.
 * @returns {Promise<object>} baris rekening
 */
export const resolveSettlementAccount = async (
  { accountNumber, holderName, ownerNikHash },
  conn,
  { forUpdate = false } = {},
) => {
  const account = accountNumber ? await repo.findAccountByHash(accountNoHash(accountNumber), conn, { forUpdate }) : null;
  if (!account || account.status !== SimAccountStatus.ACTIVE) {
    throw AppError.validation(
      [
        {
          field: 'bankAccount.accountNumber',
          code: FieldErrorCode.INVALID_VALUE,
          message: 'Nomor rekening tidak terdaftar atau tidak aktif di wondr',
        },
      ],
      'Nomor rekening tidak terdaftar atau tidak aktif di wondr (ONB-12)',
      ErrorCode.BANK_ACCOUNT_NOT_FOUND,
    );
  }
  if (account.merchantId) {
    throw AppError.conflict(
      ErrorCode.BANK_ACCOUNT_ALREADY_LINKED,
      'Nomor rekening sudah dipakai merchant lain sebagai rekening pencairan (BC-45)',
    );
  }
  if (holderName !== undefined && normalizeName(holderName) !== normalizeName(account.holderName)) {
    throw AppError.validation(
      [
        {
          field: 'bankAccount.accountHolderName',
          code: FieldErrorCode.INVALID_VALUE,
          message: 'Nama pemilik rekening tidak sama dengan nama pemegang rekening di wondr',
        },
      ],
      'Nama pemilik rekening tidak sama dengan nama pemegang rekening di wondr (BC-03)',
      ErrorCode.BANK_ACCOUNT_HOLDER_MISMATCH,
    );
  }
  if (ownerNikHash !== undefined && account.nikHash && ownerNikHash !== account.nikHash) {
    throw AppError.validation(
      [
        {
          field: 'owner.nik',
          code: FieldErrorCode.INVALID_VALUE,
          message: 'NIK pemilik tidak sama dengan NIK pemegang rekening di wondr',
        },
      ],
      'NIK pemilik tidak sama dengan NIK pemegang rekening di wondr (BC-03)',
      ErrorCode.BANK_ACCOUNT_HOLDER_MISMATCH,
    );
  }
  return account;
};
