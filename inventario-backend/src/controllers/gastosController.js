const { firma } = require("../middlewares/auth");
const { Op } = require("sequelize");
const Gasto = require("../models/Gasto");
const Venta = require("../models/Venta");
const { handler, ErrorNegocio } = require("../services/erp");

const TIPOS = ["flete", "combustible", "comision", "general", "financiero", "herramienta", "mano_obra"];

const datos = async (b) => {
  const d = {};
  if ("fecha" in b) d.fecha = b.fecha || new Date();
  if ("tipo" in b) {
    if (!TIPOS.includes(b.tipo)) throw new ErrorNegocio("Tipo de gasto inválido");
    d.tipo = b.tipo;
  }
  if ("monto" in b) {
    if (!(Number(b.monto) > 0)) throw new ErrorNegocio("El monto debe ser mayor a 0");
    d.monto = Math.round(Number(b.monto));
  }
  if ("descripcion" in b) d.descripcion = b.descripcion || null;
  if ("comprobante" in b) d.comprobante = b.comprobante || null;
  if ("venta_id" in b) {
    d.venta_id = b.venta_id ? Number(b.venta_id) : null;
    const v = d.venta_id ? await Venta.findByPk(d.venta_id) : null;
    if (d.venta_id && !v) throw new ErrorNegocio("Venta no encontrada", 404);
    if (v && !b.empresa) d.empresa = v.empresa; // el gasto de una venta es de la empresa que vendió
  }
  if ("empresa" in b && b.empresa) d.empresa = ["kenott", "tactics"].includes(b.empresa) ? b.empresa : null;
  if ("iva" in b) d.iva = Number(b.iva) > 0 ? Math.round(Number(b.iva)) : null;
  return d;
};

// GET /api/gastos?mes=2026-10&venta_id=&tipo=
const getGastos = handler(async (req, res) => {
  const { mes, venta_id, tipo, empresa } = req.query;
  const where = {};
  if (["kenott", "tactics"].includes(empresa)) where.empresa = empresa;
  if (mes && /^\d{4}-\d{2}$/.test(mes)) {
    const [y, m] = mes.split("-").map(Number);
    const fin = new Date(y, m, 0).getDate();
    where.fecha = { [Op.between]: [`${mes}-01`, `${mes}-${String(fin).padStart(2, "0")}`] };
  }
  // Período libre (desde / hasta): semana, mes, año…
  const iso = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || "");
  if (iso(req.query.desde) && iso(req.query.hasta)) where.fecha = { [Op.between]: [req.query.desde, req.query.hasta] };
  if (venta_id) where.venta_id = venta_id;
  if (tipo) where.tipo = tipo;
  const gastos = await Gasto.findAll({ where, order: [["fecha", "DESC"], ["id", "DESC"]] });
  const ventas = await Venta.findAll({ where: { id: [...new Set(gastos.map((g) => g.venta_id).filter(Boolean))] }, attributes: ["id", "numero", "cliente_nombre"] });
  const vMap = new Map(ventas.map((v) => [v.id, v]));
  // Gastos con su documento (factura o boleta) para verlo con 📎
  const conDoc = new Set((await require("../models/DocumentoCompra").findAll({ where: { gasto_id: gastos.map((g) => g.id) }, attributes: ["gasto_id"], raw: true })).map((d) => d.gasto_id));
  res.json({
    ok: true,
    data: gastos.map((g) => ({ ...g.toJSON(), con_documento: conDoc.has(g.id), venta_numero: vMap.get(g.venta_id)?.numero || null, venta_cliente: vMap.get(g.venta_id)?.cliente_nombre || null })),
  });
});

const crearGasto = handler(async (req, res) => {
  const d = await datos({ tipo: "general", ...req.body });
  if (!d.monto) throw new ErrorNegocio("Indica el monto");
  await require("../services/duplicados").revisarDuplicado(req.body, { monto: d.monto, comprobante: d.comprobante, empresa: d.empresa, venta_id: d.venta_id });
  const v = d.venta_id ? await Venta.findByPk(d.venta_id, { attributes: ["numero"] }) : null;
  const g = await Gasto.create({ ...d, origen: String(req.body?.origen || (v ? `Manual · ${v.numero}` : "Manual")).slice(0, 150), creado_por: firma(req) });
  res.status(201).json({ ok: true, data: g });
});

const actualizarGasto = handler(async (req, res) => {
  const g = await Gasto.findByPk(req.params.id);
  if (!g) throw new ErrorNegocio("Gasto no encontrado", 404);
  const d = await datos(req.body || {});
  // Si cambia el monto, avisar si queda igual a otro gasto o compra
  // …o si se carga a otra venta que ya tiene un gasto por el mismo monto
  const cambiaMonto = d.monto != null && Math.round(Number(d.monto)) !== Math.round(Number(g.monto));
  const cambiaVenta = d.venta_id && Number(d.venta_id) !== Number(g.venta_id);
  if (cambiaMonto || cambiaVenta)
    await require("../services/duplicados").revisarDuplicado(req.body, { monto: d.monto ?? g.monto, comprobante: d.comprobante ?? g.comprobante, empresa: d.empresa ?? g.empresa, venta_id: d.venta_id ?? g.venta_id, excluirGasto: g.id });
  await g.update(d);
  res.json({ ok: true, data: g });
});

const eliminarGasto = handler(async (req, res) => {
  const g = await Gasto.findByPk(req.params.id);
  if (!g) throw new ErrorNegocio("Gasto no encontrado", 404);
  await g.destroy();
  res.json({ ok: true, message: "Gasto eliminado" });
});

// GET /api/gastos/resumen?mes=YYYY-MM&empresa=   Resumen del mes: gastos de ventas, gastos generales e inventario
const resumen = handler(async (req, res) => {
  const mes = /^\d{4}-\d{2}$/.test(req.query.mes || "") ? req.query.mes : new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" }).slice(0, 7);
  const [y, m] = mes.split("-").map(Number);
  let desde = `${mes}-01`, hasta = `${mes}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(req.query.desde || "") && /^\d{4}-\d{2}-\d{2}$/.test(req.query.hasta || "")) { desde = req.query.desde; hasta = req.query.hasta; }
  const emp = ["kenott", "tactics"].includes(req.query.empresa) ? { empresa: req.query.empresa } : {};
  const gastos = await Gasto.findAll({ where: { fecha: { [Op.between]: [desde, hasta] }, ...emp }, raw: true });
  const suma = (lista) => ({ n: lista.length, monto: Math.round(lista.reduce((a, g) => a + Number(g.monto), 0)), iva: Math.round(lista.reduce((a, g) => a + Number(g.iva || 0), 0)) });
  const OrdenCompra = require("../models/OrdenCompra");
  const inv = await OrdenCompra.findAll({ where: { destino: "inventario", estado: "recibida", fecha_factura: { [Op.between]: [desde, hasta] }, ...emp }, attributes: ["subtotal", "iva", "total"], raw: true });
  const mov = await require("../services/inventario").movimientos();
  const usado = mov.filter((x) => x.tipo === "salida" && String(x.fecha) >= desde && String(x.fecha) <= hasta).reduce((a, x) => a + x.cantidad * x.costo_unit, 0);
  const ex = await require("../services/inventario").existencias();
  const de_venta = suma(gastos.filter((g) => g.venta_id)), generales = suma(gastos.filter((g) => !g.venta_id));
  res.json({ ok: true, data: {
    mes, de_venta, generales,
    inventario: { n: inv.length, compras: Math.round(inv.reduce((a, o) => a + Number(o.subtotal), 0)), iva: Math.round(inv.reduce((a, o) => a + Number(o.iva || 0), 0)),
      usado: Math.round(usado), valor_bodega: [...ex.values()].reduce((a, x) => a + x.valor, 0) },
    iva_credito: de_venta.iva + generales.iva + Math.round(inv.reduce((a, o) => a + Number(o.iva || 0), 0)),
  } });
});

module.exports = { getGastos, crearGasto, actualizarGasto, eliminarGasto, resumen, TIPOS };
