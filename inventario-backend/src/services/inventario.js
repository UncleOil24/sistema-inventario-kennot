// Inventario = bodega de MATERIALES (lo comprado sin venta, para usar después). No es la bodega de documentos (📥 Documentos).
// Entradas: compras recibidas con destino "inventario" + ajustes positivos. Salidas: "OK stock" de las ventas (desde inventario)
// + ajustes negativos. Costo: promedio ponderado de las entradas (neto).
const { Op } = require("sequelize");

async function movimientos(productoIds = null) {
  const OrdenCompra = require("../models/OrdenCompra");
  const Venta = require("../models/Venta");
  const Ajuste = require("../models/AjusteInventario");
  const filtro = productoIds ? new Set(productoIds.map(Number)) : null;
  const ok = (pid) => pid && (!filtro || filtro.has(Number(pid)));
  const [ordenes, ventas, ajustes] = await Promise.all([
    OrdenCompra.findAll({ where: { destino: "inventario", estado: "recibida" }, attributes: ["id", "numero", "proveedor_nombre", "documento", "fecha_factura", "fecha", "items", "empresa"], raw: true }),
    Venta.findAll({ where: { estado: { [Op.ne]: "anulada" } }, attributes: ["id", "numero", "cliente_nombre", "items"], raw: true }),
    Ajuste.findAll({ raw: true, order: [["fecha", "ASC"], ["id", "ASC"]] }),
  ]);
  const mov = [];
  for (const o of ordenes) for (const it of o.items || []) if (ok(it.producto_id)) mov.push({ producto_id: Number(it.producto_id), fecha: o.fecha_factura || o.fecha, tipo: "entrada", cantidad: Number(it.cantidad) || 0, costo_unit: Number(it.precio) || 0, detalle: `${o.numero} · ${o.proveedor_nombre}${o.documento ? ` · doc ${o.documento}` : ""}`, orden_id: o.id });
  for (const v of ventas) (v.items || []).forEach((it, k) => { if (it.stock?.inventario && ok(it.producto_id)) mov.push({ producto_id: Number(it.producto_id), fecha: String(it.stock.fecha || "").slice(0, 10), tipo: "salida", cantidad: Number(it.stock.cantidad) || 0, costo_unit: Number(it.stock.costo_unit) || 0, detalle: `${v.numero} · ${v.cliente_nombre || ""}`, venta_id: v.id, indice: k }); });
  for (const a of ajustes) if (ok(a.producto_id)) mov.push({ producto_id: Number(a.producto_id), fecha: a.fecha, tipo: Number(a.cantidad) >= 0 ? "ajuste +" : "ajuste −", cantidad: Math.abs(Number(a.cantidad)), costo_unit: Number(a.costo_unit) || 0, detalle: `${a.motivo || "ajuste"} · ${a.creado_por || ""}`, ajuste_id: a.id });
  return mov.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
}

// Stock y costo promedio por producto
async function existencias(productoIds = null) {
  const mov = await movimientos(productoIds);
  const r = new Map();
  for (const m of mov) {
    const x = r.get(m.producto_id) || { producto_id: m.producto_id, entradas: 0, salidas: 0, valor_entradas: 0, ultimo: null };
    if (m.tipo === "entrada" || m.tipo === "ajuste +") { x.entradas += m.cantidad; x.valor_entradas += m.cantidad * m.costo_unit; }
    else x.salidas += m.cantidad;
    x.ultimo = m.fecha;
    r.set(m.producto_id, x);
  }
  for (const x of r.values()) {
    x.stock = Math.round((x.entradas - x.salidas) * 1000) / 1000;
    x.costo_prom = x.entradas ? Math.round(x.valor_entradas / x.entradas) : 0;
    x.valor = Math.round(Math.max(0, x.stock) * x.costo_prom);
  }
  return r;
}

module.exports = { movimientos, existencias };
