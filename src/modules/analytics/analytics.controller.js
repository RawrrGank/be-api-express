import { ok } from '../../utils/response.js';
import * as service from './analytics.service.js';

export const getRevenueDashboard = async (req, res) =>
  ok(res, await service.getRevenueDashboard(req.user, req.validated.query));

export const getBusyHours = async (req, res) =>
  ok(res, await service.getBusyHours(req.user, req.validated.query));

export const getRevenueBySource = async (req, res) =>
  ok(res, await service.getRevenueBySource(req.user, req.validated.query));

export const exportRevenue = async (req, res) => {
  const { contentType, fileName, buffer } = await service.exportRevenue(req.user, req.validated.query);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Content-Length', buffer.length);
  res.end(buffer);
};

export const getRevenueByOutlet = async (req, res) =>
  ok(res, await service.getRevenueByOutlet(req.user, req.validated.query));
