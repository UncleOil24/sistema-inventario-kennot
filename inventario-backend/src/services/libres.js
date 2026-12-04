// Lo "libre" de las compras: cada línea de una compra recibida se reparte entre las líneas de su venta (de la compra
// más antigua a la más nueva). Lo que no cubre ninguna línea queda libre (sobrante). Regla: nunca se ofrece lo que ya
// cubre otra línea u otra venta (ej. adhesivo PVC repartido uno por venta: ninguno queda libre).
const { Op } = require("sequelize");
const OrdenCompra = require("../models/OrdenCompra");
const Venta = require("../models/Venta");
const { stockDe } = require("./cuadroCompra");

// { "<orden_id>:<k>": libre } para una venta y sus compras recibidas
function libresDeVenta(venta, ordenes) {
  const necesita = new Map();
  for (const i of venta?.items || []) {
    if (!i.producto_id) continue;
    const n = Math.max(0, (Number(i.cantidad) || 0) - stockDe(i));
    necesita.set(Number(i.producto_id), (necesita.get(Number(i.producto_id)) || 0) + n);
  }
  const out = {};
  for (const o of [...ordenes].filter((x) => x.estado === "recibida").sort((a, b) => a.id - b.id)) {
    (o.items || []).forEach((it, k) => {
      const pid = Number(it.producto_id);
      const q = Number(it.cantidad) || 0;
      if (!pid || !q) return;
      const usa = Math.min(q, necesita.get(pid) || 0);
      necesita.set(pid, (necesita.get(pid) || 0) - usa);
      const libre = Math.round((q - usa) * 1000) / 1000;
      if (libre > 0.0005) out[`${o.id}:${k}`] = libre;
    });
  }
  return out;
}

// Todos los sobrantes de compras recibidas de ventas activas: [{ orden_id, k, venta_id, numero, proveedor, documento, producto_id, nombre, unidad, precio, libre }]
async function todosLosLibres(t) {
  const ordenes = await OrdenCompra.findAll({ where: { estado: "recibida", venta_id: { [Op.ne]: null } }, attributes: ["id", "numero", "venta_id", "proveedor_nombre", "proveedor_id", "documento", "estado", "items"], transaction: t });
  const ventas = await Venta.findAll({ where: { id: [...new Set(ordenes.map((o) => o.venta_id))], estado: { [Op.ne]: "anulada" } }, attributes: ["id", "numero", "cliente_nombre", "items"], transaction: t });
  const out = [];
  for (const v of ventas) {
    const os = ordenes.filter((o) => o.venta_id === v.id);
    const lib = libresDeVenta(v, os);
    for (const [key, libre] of Object.entries(lib)) {
      const [oid, k] = key.split(":").map(Number);
      const o = os.find((x) => x.id === oid); const it = o.items[k];
      out.push({ orden_id: oid, k, venta_id: v.id, venta_numero: v.numero, venta_cliente: v.cliente_nombre, numero: o.numero, proveedor: o.proveedor_nombre, proveedor_id: o.proveedor_id,
        documento: o.documento, producto_id: Number(it.producto_id), nombre: it.nombre, unidad: it.unidad, precio: Math.round(Number(it.precio) || 0), libre });
    }
  }
  return out;
}

const palabras = (s) => new Set(String(s || "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/(\d)(MM|MTS?|CM|KG|LTS?|M|L)(?![A-Z0-9])/g, "$1 $2").replace(/[^A-Z0-9/]+/g, " ").split(" ")
  .filter((w) => w.length >= 2 && !["DE", "PARA", "CON", "EL", "LA", "LOS", "LAS", "UN", "UNA", "Y", "EN", "POR"].includes(w)));

// Candidatos libres para una línea de venta: mismo producto o parecido; primero de esta venta, después de otras
function candidatosPara(linea, ventaId, libres, provPedido) {
  const pid = Number(linea.producto_id);
  const w = palabras(`${linea.descripcion_cliente || ""} ${linea.nombre || ""}`);
  return libres.map((x) => {
    const wx = palabras(x.nombre);
    const comunes = [...w].filter((p) => wx.has(p));
    const num = comunes.filter((p) => /\d/.test(p)).length;
    const mismo = x.producto_id === pid;
    const parecido = comunes.length >= 3 || (comunes.length >= 2 && num >= 1);
    if (!mismo && !parecido) return null;
    const puntos = (mismo ? 10 : 0) + comunes.length + (x.venta_id === ventaId ? 5 : 0) + (provPedido && x.proveedor_id === provPedido ? 2 : 0);
    return { ...x, mismo, puntos, esta_venta: x.venta_id === ventaId };
  }).filter(Boolean).sort((a, b) => b.puntos - a.puntos).slice(0, 6);
}

module.exports = { libresDeVenta, todosLosLibres, candidatosPara };
