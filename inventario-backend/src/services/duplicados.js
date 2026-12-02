// Aviso de gasto o compra repetida: mismo monto (±$2) en los últimos 120 días, en gastos o en compras recibidas.
// Ej.: una boleta registrada como gasto y después procesada como compra, o la misma factura subida dos veces.
const { Op } = require("sequelize");

async function parecidos({ monto, comprobante, empresa, excluirGasto } = {}) {
  const Gasto = require("../models/Gasto");
  const OrdenCompra = require("../models/OrdenCompra");
  const m = Math.round(Number(monto) || 0);
  if (!(m > 0)) return [];
  const desde = new Date(Date.now() - 120 * 86400e3).toISOString().slice(0, 10);
  const emp = ["kenott", "tactics"].includes(empresa) ? { empresa } : {};
  const [gs, os] = await Promise.all([
    Gasto.findAll({ where: { monto: { [Op.between]: [m - 2, m + 2] }, fecha: { [Op.gte]: desde }, ...emp, ...(excluirGasto ? { id: { [Op.ne]: excluirGasto } } : {}) }, attributes: ["id", "descripcion", "comprobante", "fecha"], limit: 3, raw: true }),
    OrdenCompra.findAll({ where: { estado: "recibida", total: { [Op.between]: [m - 2, m + 2] }, fecha: { [Op.gte]: desde }, ...emp }, attributes: ["id", "numero", "proveedor_nombre", "documento"], limit: 3, raw: true }),
  ]);
  const doc = String(comprobante || "").replace(/\D/g, "");
  return [
    ...gs.map((g) => `gasto «${g.descripcion || "sin descripción"}»${g.comprobante ? ` (${g.comprobante})` : ""} del ${String(g.fecha).slice(0, 10)}${doc && String(g.comprobante || "").replace(/\D/g, "") === doc ? " · MISMO N° de documento" : ""}`),
    ...os.map((o) => `compra ${o.numero} de ${o.proveedor_nombre}${o.documento ? ` (doc ${o.documento})` : ""}`),
  ];
}

// Si hay parecidos y no se confirmó, se detiene con un mensaje que la app muestra como pregunta ("DUPLICADO: …")
async function revisarDuplicado(b, datos) {
  if (b?.confirmar_duplicado) return;
  const lista = await parecidos(datos);
  if (lista.length) {
    const { ErrorNegocio } = require("./erp");
    throw new ErrorNegocio(`DUPLICADO: Ya hay un registro por el mismo monto: ${lista.join("; ")}. ¿Es otro gasto de verdad?`, 409);
  }
}

module.exports = { parecidos, revisarDuplicado };
