import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireMerchantActive, requirePosActive, requireRole } from '../../middlewares/auth.js';
import { singleFileUpload } from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './pos.controller.js';
import {
  cashierCreateBody,
  cashierStatusBody,
  cashierUpdateBody,
  categoryBody,
  historyQuery,
  MAX_CSV_BYTES,
  MAX_PRODUCT_IMAGE_BYTES,
  productBody,
  productIdParams,
  productImageParams,
  productListQuery,
  productStatusBody,
  productUpdateBody,
  stockAdjustBody,
  categoryIdParams,
  cashierIdParams,
} from './pos.schema.js';

const router = Router();

router.use(authenticate, requireRole(Role.OWNER), requireMerchantActive);

router.get('/status', controller.getPosStatus);
router.post('/activate', controller.activatePos);
router.post('/deactivate', controller.deactivatePos);

router.use(requirePosActive);

router.get('/categories', controller.listCategories);
router.post('/categories', validate({ body: categoryBody }), controller.createCategory);
router.patch(
  '/categories/:categoryId',
  validate({ params: categoryIdParams, body: categoryBody }),
  controller.updateCategory,
);
router.delete('/categories/:categoryId', validate({ params: categoryIdParams }), controller.deleteCategory);

router.get('/products', validate({ query: productListQuery }), controller.listProducts);
router.post('/products', validate({ body: productBody }), controller.createProduct);
router.post('/products/import', singleFileUpload('file', { maxBytes: MAX_CSV_BYTES }), controller.importProducts);
router.get('/products/:productId', validate({ params: productIdParams }), controller.getProduct);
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

router.post(
  '/products/:productId/stock',
  validate({ params: productIdParams, body: stockAdjustBody }),
  controller.adjustStock,
);
router.get(
  '/products/:productId/stock/history',
  validate({ params: productIdParams, query: historyQuery }),
  controller.getStockHistory,
);
router.get('/stock/low', controller.listLowStock);

router.get('/cashiers', controller.listCashiers);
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
