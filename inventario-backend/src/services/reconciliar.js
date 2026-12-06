// Que lo pedido no quede dos veces: después de cualquier cambio en las compras de una venta (factura, compra manual,
// gasto que pasa a compra, "ya se compró", OK stock, mover entre ventas), lo que ya está cubierto (recibido o en
// bodega) sale de las órdenes PEDIDAS (borrador) de esa venta. Una orden que queda vacía se descarta.
// Las órdenes ya enviadas al proveedor no se tocan (se avisa en el cuadro).
const { Op } = require("sequelize");
const OrdenCompra = require("../models/OrdenCompra");
const Venta = require("../models/Venta");

// opciones.pids: productos que dejaron de pedirse en una línea (se cambió por lo comprado): para ellos se quita lo
// pedido que sobra aunque no haya llegado nada (y aunque la venta ya no los pida)
async function reconciliarPedidos(ventaId, t, motivo = "ya está cubierto", opciones = {}) {
  const forzar = new Set((opciones.pids || []).map(Number));
  if (!ventaId) return [];
  const venta = await Venta.findByPk(ventaId, { transaction: t, attributes: ["id", "items"] });
  if (!venta) return [];
  const { stockDe } = require("./cuadroCompra");
  const necesita = new Map();
  for (const i of venta.items || []) {
    const pid = Number(i.producto_id); if (!pid) continue;
    necesita.set(pid, (necesita.get(pid) || 0) + Math.max(0, (Number(i.cantidad) || 0) - (stockDe(i) || 0)));
  }
  const ordenes = await OrdenCompra.findAll({ where: { venta_id: ventaId, estado: { [Op.ne]: "anulada" } }, transaction: t, lock: t.LOCK.UPDATE, order: [["id", "DESC"]] });
  const recibido = new Map(); const pedido = new Map();
  for (const o of ordenes) for (const it of o.items || []) {
    const pid = Number(it.producto_id); if (!pid) continue;
    const m = o.estado === "recibida" ? recibido : o.estado === "borrador" ? pedido : null;
    if (m) m.set(pid, (m.get(pid) || 0) + (Number(it.cantidad) || 0));
  }
  // Exceso por producto = lo recibido + lo pedido en borrador − lo que la venta necesita (solo si hay algo pedido)
  const exceso = new Map();
  for (const [pid, p] of pedido) {
    if (forzar.has(pid)) { const e = Math.round((p + (recibido.get(pid) || 0) - (necesita.get(pid) || 0)) * 1000) / 1000; if (e > 0.0005) exceso.set(pid, Math.min(e, p)); continue; }
    if (!necesita.has(pid)) continue; // producto que la venta no pide: no se toca
    // Solo cuando algo ya llegó o salió de bodega (si no, una orden por más, p. ej. por envase, es decisión de quien compra)
    const stockLinea = (venta.items || []).filter((i) => Number(i.producto_id) === pid).reduce((a, i) => a + (stockDe(i) || 0), 0);
    if (!((recibido.get(pid) || 0) > 0 || stockLinea > 0)) continue;
    const e = Math.round(((recibido.get(pid) || 0) + p - necesita.get(pid)) * 1000) / 1000;
    if (e > 0.0005) exceso.set(pid, Math.min(e, p));
  }
  if (!exceso.size) return [];
  const { calcularTotales } = require("./erp");
  const tocadas = [];
  for (const o of ordenes) {
    if (o.estado !== "borrador") continue;
    let cambio = false;
    const its = (o.items || []).map((it) => {
      const pid = Number(it.producto_id); const q = exceso.get(pid) || 0;
      if (!(q > 0)) return it;
      const usa = Math.min(q, Number(it.cantidad)); exceso.set(pid, q - usa); cambio = true;
      return { ...it, cantidad: Math.round((Number(it.cantidad) - usa) * 1000) / 1000 };
    }).filter((it) => Number(it.cantidad) > 0);
    if (!cambio) continue;
    await o.update(its.length ? { items: its, ...calcularTotales(its) }
      : { items: its, ...calcularTotales(its), estado: "anulada", notas: `${o.notas ? `${o.notas} · ` : ""}Sin productos: ${motivo}` }, { transaction: t });
    tocadas.push(`${o.numero}${its.length ? "" : " (descartada, quedó vacía)"}`);
  }
  return tocadas;
}

// Saca una cantidad de un producto de las órdenes pedidas (borrador) de la venta (p. ej. la línea quedó conectada con
// otro producto ya comprado y su pedido original sobra)
async function quitarDeBorradores(ventaId, productoId, cantidad, t, motivo) {
  let quitar = Number(cantidad) || 0;
  if (!ventaId || !productoId || !(quitar > 0)) return [];
  const { calcularTotales } = require("./erp");
  const tocadas = [];
  const borrs = await OrdenCompra.findAll({ where: { venta_id: ventaId, estado: "borrador" }, transaction: t, lock: t.LOCK.UPDATE, order: [["id", "DESC"]] });
  for (const o of borrs) {
    if (quitar <= 0) break;
    let cambio = false;
    const its = (o.items || []).map((it) => {
      if (quitar <= 0 || Number(it.producto_id) !== Number(productoId)) return it;
      const usa = Math.min(quitar, Number(it.cantidad)); quitar -= usa; cambio = true;
      return { ...it, cantidad: Math.round((Number(it.cantidad) - usa) * 1000) / 1000 };
    }).filter((it) => Number(it.cantidad) > 0);
    if (!cambio) continue;
    await o.update(its.length ? { items: its, ...calcularTotales(its) }
      : { items: its, ...calcularTotales(its), estado: "anulada", notas: `${o.notas ? `${o.notas} · ` : ""}Sin productos: ${motivo}` }, { transaction: t });
    tocadas.push(`${o.numero}${its.length ? "" : " (descartada, quedó vacía)"}`);
  }
  return tocadas;
}

module.exports = { reconciliarPedidos, quitarDeBorradores };
