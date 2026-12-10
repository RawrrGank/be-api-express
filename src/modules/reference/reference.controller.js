import { created, ok } from '../../utils/response.js';
import * as service from './reference.service.js';

export const listBusinessTypes = async (req, res) => ok(res, await service.listBusinessTypes());
export const createBusinessType = async (req, res) => created(res, await service.createBusinessType(req.validated.body));

export const listCities = async (req, res) => ok(res, await service.listCities());
export const createCity = async (req, res) => created(res, await service.createCity(req.validated.body));

export const listMdrTariffs = async (req, res) => ok(res, await service.listMdrTariffs());
export const createMdrTariff = async (req, res) => created(res, await service.createMdrTariff(req.validated.body));

export const getNominalLimits = async (req, res) => ok(res, await service.getNominalLimits());
