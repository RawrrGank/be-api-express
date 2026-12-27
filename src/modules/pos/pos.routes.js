import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireMerchantActive, requireOutletActive, requirePosActive, requireRole } from '../../middlewares/auth.js';
import { singleFileUpload } from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './pos.controller.js';
import {
  cartValidateBody,
  cashierCreateBody,
  cashierStatusBody,
  cashierUpdateBody,
  categoryBody,
  categoryListQuery,
  categoryUpdateBody,
  copyCatalogBody,
  checkoutCashBody,
  checkoutCpmBody,
  checkoutQrisBody,
  historyQuery,
  listOrdersQuery,
  lowStockQuery,
  MAX_CSV_BYTES,
  MAX_PRODUCT_IMAGE_BYTES,
  orderIdParams,
  productCreateBody,
  productDetailQuery,
  productIdParams,
  productImageParams,
  productListQuery,
  productStatusBody,
  productUpdateBody,
  refundBody,
  reportRangeQuery,
  stockAdjustBody,
  stockHistoryQuery,
  categoryIdParams,
  cashierIdParams,
  cashierListQuery,
} from './pos.schema.js';

const router = Router();

// authenticate + requireMerchantActive berlaku untuk semua route
router.use(authenticate, requireMerchantActive, requireOutletActive);

// === Orders — OWNER + CASHIER ===
router.post('/cart/validate', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ body: cartValidateBody }), controller.validateCart);
router.get('/orders', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ query: listOrdersQuery }), controller.listOrders);
router.post('/orders/checkout/cash', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ body: checkoutCashBody }), controller.checkoutCash);
router.post('/orders/checkout/qris', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ body: checkoutQrisBody }), controller.checkoutQris);
router.post('/orders/checkout/cpm', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ body: checkoutCpmBody }), controller.checkoutCpm);
router.get('/orders/:orderId', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ params: orderIdParams }), controller.getOrder);
router.get('/orders/:orderId/receipt', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ params: orderIdParams }), controller.getReceipt);
router.post('/orders/:orderId/cancel', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ params: orderIdParams }), controller.cancelOrder);
router.post('/orders/:orderId/reopen', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ params: orderIdParams }), controller.reopenOrder);
router.post('/orders/:orderId/refund', requireRole(Role.OWNER), requirePosActive, validate({ params: orderIdParams, body: refundBody }), controller.refundOrder);

// === Katalog (baca saja) — OWNER + CASHIER: kasir butuh kategori & produk untuk transaksi ===
router.get('/categories', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ query: categoryListQuery }), controller.listCategories);
router.get('/products', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ query: productListQuery }), controller.listProducts);
router.get('/products/:productId', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ params: productIdParams, query: productDetailQuery }), controller.getProduct);

// === Stok per outlet — OWNER semua outlet; CASHIER hanya outletnya & hanya stok masuk (IN), dicek di service ===
router.post('/products/:productId/stock', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ params: productIdParams, body: stockAdjustBody }), controller.adjustStock);
router.get('/products/:productId/stock/history', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ params: productIdParams, query: stockHistoryQuery }), controller.getStockHistory);
router.get('/stock/low', requireRole(Role.OWNER, Role.CASHIER), requirePosActive, validate({ query: lowStockQuery }), controller.listLowStock);

// === OWNER only ===
router.use(requireRole(Role.OWNER));

router.get('/status', controller.getPosStatus);
router.post('/activate', controller.activatePos);
router.post('/deactivate', controller.deactivatePos);
router.get('/reports/sales', requirePosActive, validate({ query: reportRangeQuery }), controller.getSalesReport);
router.get('/reports/cashiers', requirePosActive, validate({ query: reportRangeQuery }), controller.getCashierReport);

router.use(requirePosActive);

router.post('/categories', validate({ body: categoryBody }), controller.createCategory);
router.patch(
  '/categories/:categoryId',
  validate({ params: categoryIdParams, body: categoryUpdateBody }),
  controller.updateCategory,
);
router.delete('/categories/:categoryId', validate({ params: categoryIdParams }), controller.deleteCategory);

// Salin/reset katalog antar-outlet (PRD-11) — OWNER only
router.post('/catalog/copy', validate({ body: copyCatalogBody }), controller.copyCatalog);

router.post('/products', validate({ body: productCreateBody }), controller.createProduct);
router.post('/products/import', singleFileUpload('file', { maxBytes: MAX_CSV_BYTES }), controller.importProducts);
router.patch(
  '/products/:productId',
  validate({ params: productIdParams, body: productUpdateBody }),
  controller.updateProduct,
);
router.delete('/products/:productId', validate({ params: productIdParams }), controller.deleteProduct);
router.patch(
  '/products/:productId/status',
  validate({ params: productIdParams, body: productStatusBody }),
  controller.setProductStatus,
);
router.post(
  '/products/:productId/images',
  validate({ params: productIdParams }),
  singleFileUpload('file', { maxBytes: MAX_PRODUCT_IMAGE_BYTES }),
  controller.uploadProductImage,
);
router.delete(
  '/products/:productId/images/:imageId',
  validate({ params: productImageParams }),
  controller.deleteProductImage,
);


router.get('/cashiers', validate({ query: cashierListQuery }), controller.listCashiers);
router.post('/cashiers', validate({ body: cashierCreateBody }), controller.createCashier);
router.get('/cashiers/:cashierId', validate({ params: cashierIdParams }), controller.getCashier);
router.patch(
  '/cashiers/:cashierId',
  validate({ params: cashierIdParams, body: cashierUpdateBody }),
  controller.updateCashier,
);
router.post(
  '/cashiers/:cashierId/reset-password',
  validate({ params: cashierIdParams }),
  controller.resetCashierPassword,
);
router.patch(
  '/cashiers/:cashierId/status',
  validate({ params: cashierIdParams, body: cashierStatusBody }),
  controller.setCashierStatus,
);
router.get(
  '/cashiers/:cashierId/login-history',
  validate({ params: cashierIdParams, query: historyQuery }),
  controller.getCashierLoginHistory,
);

export default router;
