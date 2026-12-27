import { created, noContent, ok, paged } from '../../utils/response.js';
import * as posService from './pos.service.js';

export const getPosStatus = async (req, res) => ok(res, await posService.getPosStatus(req.user));
export const activatePos = async (req, res) => ok(res, await posService.setPosActive(req.user, true));
export const deactivatePos = async (req, res) => ok(res, await posService.setPosActive(req.user, false));

export const listCategories = async (req, res) => ok(res, await posService.listCategories(req.user, req.validated.query));
export const copyCatalog = async (req, res) => ok(res, await posService.copyCatalog(req.user, req.validated.body));
export const createCategory = async (req, res) => {
  const category = await posService.createCategory(req.user, req.validated.body);
  return created(res, category, `${req.baseUrl}/categories/${category.id}`);
};
export const updateCategory = async (req, res) =>
  ok(res, await posService.updateCategory(req.user, req.params.categoryId, req.validated.body));
export const deleteCategory = async (req, res) => {
  await posService.deleteCategory(req.user, req.params.categoryId);
  return noContent(res);
};

export const listProducts = async (req, res) => {
  const { items, pageInfo } = await posService.listProducts(req.user, req.validated.query);
  return paged(res, items, pageInfo);
};
export const createProduct = async (req, res) => {
  const product = await posService.createProduct(req.user, req.validated.body);
  return created(res, product, `${req.baseUrl}/products/${product.id}`);
};
export const importProducts = async (req, res) => ok(res, await posService.importProductsCsv(req.user, req.file));
export const getProduct = async (req, res) =>
  ok(res, await posService.getProduct(req.user, req.params.productId, req.validated.query));
export const updateProduct = async (req, res) =>
  ok(res, await posService.updateProduct(req.user, req.params.productId, req.validated.body));
export const deleteProduct = async (req, res) => {
  await posService.deleteProduct(req.user, req.params.productId);
  return noContent(res);
};
export const setProductStatus = async (req, res) =>
  ok(res, await posService.setProductStatus(req.user, req.params.productId, req.validated.body));
export const uploadProductImage = async (req, res) => {
  const image = await posService.uploadProductImage(req.user, req.params.productId, req.file);
  return created(res, image, `${req.baseUrl}/products/${req.params.productId}/images/${image.id}`);
};
export const deleteProductImage = async (req, res) => {
  await posService.deleteProductImage(req.user, req.params.productId, req.params.imageId);
  return noContent(res);
};

export const adjustStock = async (req, res) =>
  ok(res, await posService.adjustStock(req.user, req.params.productId, req.validated.body));
export const getStockHistory = async (req, res) => {
  const { items, pageInfo } = await posService.getStockHistory(req.user, req.params.productId, req.validated.query);
  return paged(res, items, pageInfo);
};
export const listLowStock = async (req, res) => ok(res, await posService.listLowStock(req.user, req.validated.query));

export const listCashiers = async (req, res) =>
  ok(res, await posService.listCashiers(req.user, req.validated.query));
export const createCashier = async (req, res) => {
  const result = await posService.createCashier(req.user, req.validated.body);
  return created(res, result, `${req.baseUrl}/cashiers/${result.cashier.id}`);
};
export const getCashier = async (req, res) =>
  ok(res, await posService.getCashier(req.user, req.params.cashierId));
export const updateCashier = async (req, res) =>
  ok(res, await posService.updateCashier(req.user, req.params.cashierId, req.validated.body));
export const resetCashierPassword = async (req, res) =>
  ok(res, await posService.resetCashierPassword(req.user, req.params.cashierId));
export const setCashierStatus = async (req, res) =>
  ok(res, await posService.setCashierStatus(req.user, req.params.cashierId, req.validated.body));
export const getCashierLoginHistory = async (req, res) => {
  const { items, pageInfo } = await posService.getCashierLoginHistory(
    req.user,
    req.params.cashierId,
    req.validated.query,
  );
  return paged(res, items, pageInfo);
};

// ---------------- Orders (M5) ----------------

export const checkoutCash = async (req, res) => {
  const order = await posService.checkoutCash(req.user, req.validated.body);
  return created(res, order, `${req.baseUrl}/orders/${order.id}`);
};

export const checkoutQris = async (req, res) => {
  const order = await posService.checkoutQris(req.user, req.validated.body);
  return created(res, order, `${req.baseUrl}/orders/${order.id}`);
};

export const checkoutCpm = async (req, res) => {
  const order = await posService.checkoutCpm(req.user, req.validated.body);
  return created(res, order, `${req.baseUrl}/orders/${order.id}`);
};

export const listOrders = async (req, res) => {
  const { items, pageInfo } = await posService.listOrders(req.user, req.validated.query);
  return paged(res, items, pageInfo);
};

export const getOrder = async (req, res) => ok(res, await posService.getOrder(req.user, req.params.orderId));

export const cancelOrder = async (req, res) => ok(res, await posService.cancelOrder(req.user, req.params.orderId));

export const reopenOrder = async (req, res) => ok(res, await posService.reopenOrder(req.user, req.params.orderId));

export const refundOrder = async (req, res) =>
  ok(res, await posService.refundOrder(req.user, req.params.orderId, req.validated.body));

export const validateCart = async (req, res) => ok(res, await posService.validateCart(req.user, req.validated.body));

export const getReceipt = async (req, res) => ok(res, await posService.getOrder(req.user, req.params.orderId));

export const getSalesReport = async (req, res) => ok(res, await posService.getSalesReport(req.user, req.validated.query));

export const getCashierReport = async (req, res) => ok(res, await posService.getCashierReport(req.user, req.validated.query));
