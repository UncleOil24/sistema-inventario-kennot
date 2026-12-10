const { Op } = require("sequelize");
const Encargo = require("../models/Encargo");
const { handler, ErrorNegocio } = require("../services/erp");
const { firma, esAdmin } = require("../middlewares/auth");
const { actividad } = require("../services/encargos");

// GET /api/encargos  — gerencia: los de los últimos 60 días; un área: los suyos pendientes y los hechos de la semana
const listar = handler(async (req, res) => {
  const where = esAdmin(req)
    ? { createdAt: { [Op.gte]: new Date(Date.now() - 60 * 864e5) } }
    : { area: req.usuario?.rol === "operativo" ? "operativo" : "comercial", [Op.or]: [{ estado: "pendiente" }, { hecho_en: { [Op.gte]: new Date(Date.now() - 7 * 864e5) } }] };
  if (req.query.tipo && req.query.ref) Object.assign(where, { tipo: req.query.tipo, ref_id: String(req.query.ref) });
  res.json({ ok: true, data: await Encargo.findAll({ where, order: [["id", "DESC"]], limit: 200 }) });
});

// POST /api/encargos  { area, tipo, ref_id, referencia, mensaje }  (gerencia)
const crear = handler(async (req, res) => {
  const b = req.body || {};
  const mensaje = String(b.mensaje || "").trim();
  if (!mensaje) throw new ErrorNegocio("Escribe qué debe hacer");
  const e = await Encargo.create({
    area: ["comercial", "operativo"].includes(b.area) ? b.area : "comercial",
    tipo: ["cotizacion", "licitacion", "venta", "libre"].includes(b.tipo) ? b.tipo : "libre",
    ref_id: b.ref_id != null ? String(b.ref_id).slice(0, 40) : null, referencia: String(b.referencia || "").slice(0, 250) || null,
    mensaje: mensaje.slice(0, 2000), creado_por: firma(req),
  });
  res.status(201).json({ ok: true, data: e });
});

// POST /api/encargos/:id/hecho  { respuesta }  (el área lo marca hecho)
const hecho = handler(async (req, res) => {
  const e = await Encargo.findByPk(req.params.id);
  if (!e) throw new ErrorNegocio("Encargo no encontrado", 404);
  const respuesta = String(req.body?.respuesta || "").trim() || "Hecho";
  await e.update({ estado: "hecho", respuesta: respuesta.slice(0, 2000), hecho_por: firma(req), hecho_en: new Date(), visto: false });
  await actividad(req, `Respondió a gerencia: «${e.mensaje}»${e.referencia ? ` (${e.referencia})` : ""} → ${respuesta}`, { tipo: e.tipo, ref: e.ref_id });
  res.json({ ok: true, data: e });
});

// POST /api/encargos/:id/visto  (gerencia ya vio la respuesta)
const visto = handler(async (req, res) => {
  await Encargo.update({ visto: true }, { where: { id: req.params.id } });
  res.json({ ok: true });
});

// DELETE /api/encargos/:id  (gerencia lo retira)
const eliminar = handler(async (req, res) => {
  await Encargo.destroy({ where: { id: req.params.id } });
  res.json({ ok: true });
});

// GET /api/encargos/actividad?rol=comercial&dias=30  — qué hicieron las áreas (gerencia)
const verActividad = handler(async (req, res) => {
  const dias = Math.min(180, Math.max(1, Number(req.query.dias) || 30));
  const where = { tabla: "actividad", createdAt: { [Op.gte]: new Date(Date.now() - dias * 864e5) } };
  if (req.query.rol) where.campo = String(req.query.rol);
  const filas = await require("../models/RegistroCambio").findAll({ where, order: [["id", "DESC"]], limit: 400, raw: true });
  res.json({ ok: true, data: filas.map((f) => ({ id: f.id, fecha: f.createdAt, usuario: f.usuario, rol: f.campo, tipo: f.antes, ref: f.despues, texto: f.motivo })) });
});

module.exports = { listar, crear, hecho, visto, eliminar, verActividad };
