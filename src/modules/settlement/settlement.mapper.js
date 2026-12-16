import { toJakartaIso } from '../../utils/datetime.js';
import { maskEncrypted } from '../../utils/sensitive.js';

const iso = (v) => (v ? toJakartaIso(v) : null);

/** components.schemas.SettlementListItem — rekening tujuan selalu termasking (BC-46). */
export const toSettlementListItem = (s) => ({
  id: s.id,
  merchantId: s.merchantId,
  merchantName: s.merchantName,
  status: s.status,
  periodStart: iso(s.periodStart),
  periodEnd: iso(s.periodEnd),
  transactionCount: s.count,
  grossAmount: s.gross,
  mdrAmount: s.mdr,
  netAmount: s.net,
  accountNumberMasked: s.accountNoEnc ? maskEncrypted(s.accountNoEnc) : null,
  accountHolderName: s.accountHolderName ?? null,
  failureReason: s.failureReason ?? null,
  createdAt: iso(s.createdAt),
  outlet: s.outlet ?? null,
});

/** components.schemas.Settlement */
export const toSettlement = (s, payments) => ({
  ...toSettlementListItem(s),
  payments: payments.map((p) => ({
    paymentId: p.id,
    source: p.source,
    amount: p.amount,
    mdrAmount: p.mdrAmount,
    netAmount: p.amount - p.mdrAmount,
    referenceNo: p.referenceNo ?? null,
    paidAt: iso(p.paidAt),
  })),
});
