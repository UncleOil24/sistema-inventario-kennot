const { firma } = require("../middlewares/auth");
const { Op } = require("sequelize");
const sequelize = require("../../config/database");
const OrdenCompra = require("../models/OrdenCompra");
const Proveedor = require("../models/Proveedor");
const Producto = require("../models/Producto");
const Pago = require("../models/Pago");
const Venta = require("../models/Venta");
const {
  handler, ErrorNegocio, calcularTotales, normalizarItems, estadoPago,
} = require("../services/erp");
const { origenDe, normProv } = require("../services/precios");

const numeroOC = (id) => `C-${String(id).padStart(4, "0")}`; // nuestra compra al proveedor (la OC es la del cliente)
const hoyISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
const sumarDias = (f, n) => { const d = new Date(`${String(f).slice(0, 10)}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + (Number(n) || 0)); return d.toISOString().slice(0, 10); };
const empresaValida = (e) => (["kenott", "tactics"].includes(e) ? e : null);
// Vencimiento de la factura del proveedor: fecha de la factura + su plazo de pago (vacío = contado)
const vencimientoDe = async (proveedorId, fechaFactura, t) => {
  const prov = proveedorId ? await Proveedor.findByPk(proveedorId, { transaction: t, attributes: ["plazo_pago_dias"] }) : null;
  return sumarDias(fechaFactura, prov?.plazo_pago_dias || 0);
};

// Completa nombre/unidad desde la BD y valida que los productos existan
const prepararItems = async (itemsBody, t) => {
  const items = normalizarItems(itemsBody);
  const productos = await Producto.findAll({ where: { id: items.map((i) => i.producto_id) }, transaction: t });
  const mapa = new Map(productos.map((p) => [p.id, p]));
  return items.map((i) => {
    const p = mapa.get(i.producto_id);
    if (!p) throw new ErrorNegocio(`Producto ${i.producto_id} no existe`, 404);
    return { producto_id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, cantidad: i.cantidad, precio: i.precio };
  });
};

const datosProveedor = async (proveedor_id, t) => {
  if (!proveedor_id) throw new ErrorNegocio("Debe seleccionar un proveedor");
  const prov = await Proveedor.findByPk(proveedor_id, { transaction: t });
  if (!prov) throw new ErrorNegocio("Proveedor no encontrado", 404);
  return { proveedor_id: prov.id, proveedor_nombre: prov.nombre };
};

// GET /api/ordenes-compra?estado=&estado_pago=&proveedor_id=&venta_id=&busqueda=
const getOrdenes = handler(async (req, res) => {
  const { estado, estado_pago, proveedor_id, venta_id, busqueda } = req.query;
  const where = {};
  if (venta_id) where.venta_id = venta_id;
  if (estado) where.estado = estado;
  if (estado_pago) where.estado_pago = estado_pago;
  if (proveedor_id) where.proveedor_id = proveedor_id;
  if (["kenott", "tactics"].includes(req.query.empresa)) where.empresa = req.query.empresa;
  if (busqueda) {
    where[Op.or] = ["numero", "proveedor_nombre", "documento", "notas"].map((c) => ({ [c]: { [Op.iLike]: `%${busqueda}%` } }));
  }
  const data = await OrdenCompra.findAll({ where, order: [["id", "DESC"]] });
  // Venta para la que se compró (para agrupar en la lista)
  const ventaIds = [...new Set(data.map((o) => o.venta_id).filter(Boolean))];
  const ventas = ventaIds.length ? await Venta.findAll({ where: { id: ventaIds }, attributes: ["id", "numero", "cliente_nombre", "orden_compra_cliente", "id_solicitud", "fecha", "subtotal", "empresa", "etapa", "estado", "costo_total", "cotizacion_id"], raw: true }) : [];
  // Costo cotizado (el de la cotización al cotizar) para comparar con lo comprado; solo quien ve costos
  if (require("../middlewares/auth").veCostos(req)) {
    const cotIds = ventas.map((x) => x.cotizacion_id).filter(Boolean);
    const cots = cotIds.length ? await require("../models/Cotizacion").findAll({ where: { id: cotIds }, attributes: ["id", "costo_total", "items"], raw: true }) : [];
    const cc = new Map(cots.map((c) => [c.id, c]));
    // Gastos de cada venta (para la utilidad real)
    const gs = await require("../models/Gasto").findAll({ where: { venta_id: ventas.map((x) => x.id) }, attributes: ["venta_id", "monto", "iva"], raw: true });
    for (const x of ventas) {
      const c = cc.get(x.cotizacion_id);
      x.costo_cotizado = Number(c?.costo_total) || Number(x.costo_total) || 0;
      // Líneas de la cotización sin costo: el cotizado queda corto y no sirve para comparar
      x.cotizado_sin_precio = c ? (c.items || []).filter((i) => !(Number(i.costo) > 0) && Number(i.cantidad) > 0).length : 0;
      x.costo_proyectado = Number(x.costo_total) || 0; // lo que hoy dicen los cuadros de compra
      x.gastos_neto = Math.round(gs.filter((g) => g.venta_id === x.id).reduce((a, g) => a + Number(g.monto) - Number(g.iva || 0), 0));
    }
  }
  for (const x of ventas) { delete x.costo_total; if (!x.costo_cotizado) delete x.cotizacion_id; }
  // Ventas con todo el material comprado que falta confirmar como "productos listos" (se confirma desde Compras)
  try {
    const completas = new Set((await require("../services/cuadroCompra").materialCompleto(ventas.filter((x) => ["registrada", "aceptada"].includes(x.etapa)).map((x) => x.id))).map((x) => x.id));
    for (const x of ventas) if (completas.has(x.id)) x.material_completo = true;
    const faltan = new Map((await require("../services/cuadroCompra").listasConFaltantes(ventas.filter((x) => x.etapa === "lista").map((x) => x.id))).map((x) => [x.id, x.faltan]));
    for (const x of ventas) if (faltan.has(x.id)) x.faltan_compras = faltan.get(x.id);
  } catch { /* solo aviso */ }
  const v = new Map(ventas.map((x) => [x.id, x]));
  res.json({ ok: true, data: data.map((o) => ({ ...o.toJSON(), venta: v.get(o.venta_id) || null })) });
});

// GET /api/ordenes-compra/:id  (incluye pagos)
const getOrden = handler(async (req, res) => {
  const oc = await OrdenCompra.findByPk(req.params.id);
  if (!oc) throw new ErrorNegocio("Orden no encontrada", 404);
  const pagos = await Pago.findAll({ where: { orden_compra_id: oc.id }, order: [["fecha", "ASC"], ["id", "ASC"]] });
  const documentos = await require("../models/DocumentoCompra").findAll({ where: { orden_id: oc.id }, attributes: ["id", "tipo", "folio", "fecha", "monto", "nombre_archivo", "creado_por", "createdAt"], order: [["id", "ASC"]] });
  const grupo = oc.factura_grupo ? await sequelize.query(`SELECT o.id, o.numero, o.total::float AS total, o.monto_pagado::float AS pagado, v.numero AS venta_numero, v.cliente_nombre AS venta_cliente, o.proveedor_nombre AS proveedor, o.documento, o.subtotal::float AS subtotal, o.items, o.venta_id, o.destino, o.estado FROM ordenes_compra o LEFT JOIN ventas v ON v.id = o.venta_id
    WHERE o.factura_grupo = :g AND o.estado <> 'anulada' ORDER BY o.id`, { replacements: { g: oc.factura_grupo }, type: sequelize.QueryTypes.SELECT }) : [];
  // Venta de la compra (para el nombre del archivo al imprimir)
  const v = oc.venta_id ? await Venta.findByPk(oc.venta_id, { attributes: ["numero", "cliente_nombre"] }) : null;
  const notas_credito = await require("../models/NotaCreditoCompra").findAll({ where: { orden_id: oc.id }, order: [["fecha", "ASC"]] });
  // Archivo de la factura aunque no quedó guardado en esta compra: en otra compra de la misma factura o en 📥 Documentos
  let archivo_factura = null;
  if (!documentos.length) {
    const DC = require("../models/DocumentoCompra");
    const otras = grupo.filter((g) => g.id !== oc.id).map((g) => g.id);
    const d2 = otras.length ? await DC.findOne({ where: { orden_id: otras }, attributes: ["id", "orden_id", "nombre_archivo"], order: [["id", "ASC"]] }) : null;
    if (d2) archivo_factura = { url: `/ordenes-compra/${d2.orden_id}/documentos/${d2.id}`, nombre: d2.nombre_archivo, origen: `guardado en ${grupo.find((g) => g.id === d2.orden_id)?.numero || "otra compra"}` };
    else {
      const DB = require("../models/DocumentoBandeja");
      const cond = [{ orden_id: [oc.id, ...otras] }];
      if (oc.documento) cond.push({ folio: { [Op.iLike]: String(oc.documento).replace(/^0+/, "%") }, proveedor: { [Op.iLike]: `%${String(oc.proveedor_nombre || "").split(" ")[0]}%` } });
      const b = await DB.findOne({ where: { [Op.or]: cond, estado: { [Op.ne]: "descartado" } }, attributes: ["id", "nombre_archivo"], order: [["id", "DESC"]] });
      if (b) archivo_factura = { url: `/bandeja/${b.id}/archivo`, nombre: b.nombre_archivo, origen: "en 📥 Documentos" };
    }
  }
  // Lo libre de cada producto de esta compra (lo que no cubre ninguna línea de su venta)
  let libres = {};
  if (oc.estado === "recibida" && oc.venta_id) {
    const vv = await Venta.findByPk(oc.venta_id, { attributes: ["id", "items"] });
    const os = await OrdenCompra.findAll({ where: { venta_id: oc.venta_id, estado: "recibida" }, attributes: ["id", "estado", "items"] });
    const lib = require("../services/libres").libresDeVenta(vv, os);
    for (const [key, q] of Object.entries(lib)) { const [oid, k] = key.split(":").map(Number); if (oid === oc.id) libres[k] = q; }
  }
  res.json({ ok: true, data: { ...oc.toJSON(), libres, pagos, documentos, archivo_factura, grupo, notas_credito, venta_numero: v?.numero || null, venta_cliente: v?.cliente_nombre || null } });
});

// GET /api/ordenes-compra/:id/repartir   -> qué ventas necesitan cada producto de esta compra (para repartirla)
const datosRepartir = handler(async (req, res) => {
  const oc = await OrdenCompra.findByPk(req.params.id);
  if (!oc) throw new ErrorNegocio("Orden no encontrada", 404);
  const { pendientesPorProducto, repartoInicial } = require("../services/repartoCompra");
  const pend = await pendientesPorProducto((oc.items || []).map((i) => i.producto_id), oc.venta_id, { excluirOrdenId: oc.id });
  const actual = oc.venta_id ? await Venta.findByPk(oc.venta_id, { attributes: ["id", "numero", "cliente_nombre"] }) : null;
  const items = (oc.items || []).map((i, indice) => {
    const cands = [...(pend.get(Number(i.producto_id)) || [])];
    // La venta actual de la compra siempre es opción; el reparto parte como está hoy (todo a esa venta)
    if (actual && !cands.some((c) => c.venta_id === actual.id)) cands.unshift({ venta_id: actual.id, numero: actual.numero, cliente: actual.cliente_nombre, falta: 0 });
    return { indice, producto_id: i.producto_id, nombre: i.nombre, unidad: i.unidad, cantidad: Number(i.cantidad), precio: Number(i.precio), ventas_pendientes: cands,
      reparto: actual ? [{ venta_id: actual.id, cantidad: Number(i.cantidad) }] : repartoInicial(i.cantidad, cands, null) };
  });
  res.json({ ok: true, data: { orden: { id: oc.id, numero: oc.numero, venta_id: oc.venta_id, estado: oc.estado, monto_pagado: Number(oc.monto_pagado), documento: oc.documento }, items } });
});

// POST /api/ordenes-compra/:id/repartir   { items: [{ indice, reparto: [{ venta_id | null, cantidad }] }] }
// Corrige una compra registrada en el lugar equivocado: se divide en una compra por venta (mismo documento, IVA en proporción)
const repartir = handler(async (req, res) => {
  const { dividir } = require("../services/repartoCompra");
  const out = await sequelize.transaction(async (t) => {
    const oc = await OrdenCompra.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!oc) throw new ErrorNegocio("Orden no encontrada", 404);
    if (oc.estado === "anulada") throw new ErrorNegocio("La compra está anulada");
    await OrdenCompra.quitarPagosAutomaticos(oc, t); // contado / crédito empresa: se vuelven a pagar solas por parte
    if (Number(oc.monto_pagado) > 0) throw new ErrorNegocio("La compra ya tiene pagos: repártela antes de pagar, o quita el pago primero");
    const porIndice = new Map((req.body?.items || []).map((x) => [Number(x.indice), x.reparto]));
    const lineas = (oc.items || []).map((it, k) => ({ ...it, reparto: porIndice.get(k) }));
    const partes = dividir(lineas, { neto: Number(oc.subtotal), iva: Number(oc.iva), total: Number(oc.total), principal: oc.venta_id, ventaPorDefecto: oc.venta_id });
    const p0 = partes[0];
    const grupo = partes.length > 1 ? oc.factura_grupo || `F${oc.id}` : oc.factura_grupo;
    await oc.update({ items: p0.items, subtotal: p0.neto, iva: p0.iva, total: p0.total, venta_id: p0.venta_id, factura_grupo: grupo }, { transaction: t });
    const DocumentoCompra = require("../models/DocumentoCompra");
    const docs = await DocumentoCompra.findAll({ where: { orden_id: oc.id }, transaction: t });
    const nuevas = [];
    for (const [n, pt] of partes.slice(1).entries()) {
      const v2 = pt.venta_id ? await Venta.findByPk(pt.venta_id, { transaction: t, attributes: ["id", "empresa"] }) : null;
      const o2 = await OrdenCompra.create({
        proveedor_id: oc.proveedor_id, proveedor_nombre: oc.proveedor_nombre, venta_id: v2?.id || null, fecha: oc.fecha, empresa: oc.empresa || v2?.empresa || null,
        items: pt.items, subtotal: pt.neto, iva: pt.iva, total: pt.total, documento: oc.documento, fecha_factura: oc.fecha_factura,
        estado: oc.estado, fecha_recepcion: oc.fecha_recepcion, fecha_vencimiento: oc.fecha_vencimiento, factura_grupo: grupo, tipo_pago: oc.tipo_pago,
        notas: `Repartida desde ${oc.numero} (${n + 2} de ${partes.length})`, creado_por: firma(req),
      }, { transaction: t });
      await o2.update({ numero: `C-${String(o2.id).padStart(4, "0")}` }, { transaction: t });
      for (const d of docs) await DocumentoCompra.create({ orden_id: o2.id, folio: d.folio, fecha: d.fecha, monto: d.monto, nombre_archivo: d.nombre_archivo, mime: d.mime, datos: d.datos, creado_por: firma(req), tipo: d.tipo }, { transaction: t });
      nuevas.push(o2);
    }
    return [oc, ...nuevas].map((o) => ({ id: o.id, numero: o.numero, venta_id: o.venta_id, total: Number(o.total) }));
  });
  res.json({ ok: true, data: { partes: out } });
});

// PUT /api/ordenes-compra/:id/venta   { venta_id | null }   -> para qué venta se compró (sirve en cualquier estado)
const asignarVenta = handler(async (req, res) => {
  const oc = await OrdenCompra.findByPk(req.params.id);
  if (!oc) throw new ErrorNegocio("Orden no encontrada", 404);
  const ventaId = req.body?.venta_id ? Number(req.body.venta_id) : null;
  const antes = oc.venta_id ? (await Venta.findByPk(oc.venta_id, { attributes: ["numero"] }))?.numero : "sin venta";
  if (ventaId) {
    const v = await Venta.findByPk(ventaId);
    if (!v) throw new ErrorNegocio("Venta no encontrada", 404);
    await oc.update({ venta_id: v.id, proyecto_id: null });
  } else {
    await oc.update({ venta_id: null });
  }
  const despues = ventaId ? (await Venta.findByPk(ventaId, { attributes: ["numero"] }))?.numero : "sin venta";
  if (antes !== despues) await require("../services/precios").registrar({ usuario: firma(req), tabla: "ordenes_compra", registro_id: oc.id, campo: "venta", antes, despues, motivo: `${oc.numero}: ${String(req.body?.motivo || "cambio de venta").slice(0, 300)}` });
  res.json({ ok: true, data: oc });
});

// POST /api/ordenes-compra   -> queda en "borrador"
const crearOrden = handler(async (req, res) => {
  const { proveedor_id, items, fecha_vencimiento, documento, notas } = req.body;
  const venta_id = req.body.venta_id ? Number(req.body.venta_id) : null;
  const oc = await sequelize.transaction(async (t) => {
    const prov = await datosProveedor(proveedor_id, t);
    const itemsOk = await prepararItems(items, t);
    const venta = venta_id ? await Venta.findByPk(venta_id, { transaction: t, attributes: ["empresa"] }) : null;
    const nueva = await OrdenCompra.create({
      ...prov, items: itemsOk, ...calcularTotales(itemsOk),
      empresa: empresaValida(req.body.empresa) || venta?.empresa || null,
      fecha_factura: documento ? (req.body.fecha_factura || hoyISO()) : null,
      fecha_vencimiento: fecha_vencimiento || null, documento, notas, venta_id,
      creado_por: firma(req),
    }, { transaction: t });
    await nueva.update({ numero: numeroOC(nueva.id) }, { transaction: t });
    return nueva;
  });
  res.status(201).json({ ok: true, data: oc });
});

// PUT /api/ordenes-compra/:id   -> solo en borrador
const actualizarOrden = handler(async (req, res) => {
  const oc = await sequelize.transaction(async (t) => {
    const orden = await OrdenCompra.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!orden) throw new ErrorNegocio("Orden no encontrada", 404);
    if (orden.estado !== "borrador") throw new ErrorNegocio("Solo se pueden editar órdenes en borrador");
    const cambios = {};
    if (req.body.proveedor_id) Object.assign(cambios, await datosProveedor(req.body.proveedor_id, t));
    if (req.body.items) {
      const itemsOk = await prepararItems(req.body.items, t);
      Object.assign(cambios, { items: itemsOk, ...calcularTotales(itemsOk) });
    }
    for (const c of ["fecha_vencimiento", "documento", "notas", "fecha_factura"]) if (c in req.body) cambios[c] = req.body[c] || null;
    if ("empresa" in req.body) cambios.empresa = empresaValida(req.body.empresa);
    await orden.update(cambios, { transaction: t });
    return orden;
  });
  res.json({ ok: true, data: oc });
});

// POST /api/ordenes-compra/:id/recibir   { registrar_precios = true, documento }
// Marca la compra como recibida. Con registrar_precios, lo pagado real queda en el historial
// de precios del proveedor (documento = factura) y se recalcula el precio vigente.
const recibirOrden = handler(async (req, res) => {
  const { documento } = req.body || {};
  const registrar = (req.body?.registrar_precios ?? req.body?.actualizar_costos) !== false;
  const oc = await sequelize.transaction(async (t) => {
    const orden = await OrdenCompra.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!orden) throw new ErrorNegocio("Orden no encontrada", 404);
    if (orden.estado !== "borrador") throw new ErrorNegocio(`La orden ya está ${orden.estado}`);
    const conFactura = documento || orden.documento;
    const fechaFactura = conFactura ? (req.body.fecha_factura || orden.fecha_factura || hoyISO()) : null;
    await orden.update({
      estado: "recibida", fecha_recepcion: new Date(),
      ...(documento ? { documento } : {}),
      ...(fechaFactura ? { fecha_factura: fechaFactura } : {}),
      // Si no se anotó el vencimiento, se calcula con el plazo del proveedor (desde la factura o, sin ella, desde hoy)
      ...(orden.fecha_vencimiento ? {} : { fecha_vencimiento: await vencimientoDe(orden.proveedor_id, fechaFactura || hoyISO(), t) }),
    }, { transaction: t });
    if (registrar) {
      const origen = await origenDe(orden.proveedor_nombre, t);
      const doc = orden.documento ? `FACT. ${orden.documento}` : orden.numero;
      const { precioDesdeFactura } = require("./facturaCompraController");
      for (const item of orden.items) {
        const p = await Producto.findByPk(item.producto_id, { transaction: t, lock: t.LOCK.UPDATE });
        if (!p || !(Number(item.precio) > 0)) continue;
        // Con la fecha de la factura (no la de hoy), para comparar bien por fecha
        await precioDesdeFactura(p, {
          proveedor: normProv(orden.proveedor_nombre), precio: Number(item.precio), fecha: fechaFactura || hoyISO(), documento: doc,
          cantidad: item.cantidad, unidad: item.unidad, origen, usuario: firma(req), motivo: `Compra ${orden.numero}`,
        }, t);
      }
    }
    return orden;
  });
  res.json({ ok: true, data: oc });
});

// PUT /api/ordenes-compra/:id/factura   { documento, fecha_factura, fecha_vencimiento, empresa }
// La factura del proveedor se puede anotar en cualquier momento (borrador o recibida). Es lo que suma al
// crédito fiscal del IVA del mes de la factura, en la empresa que compra.
const registrarFactura = handler(async (req, res) => {
  const oc = await sequelize.transaction(async (t) => {
    const orden = await OrdenCompra.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!orden) throw new ErrorNegocio("Orden no encontrada", 404);
    if (orden.estado === "anulada") throw new ErrorNegocio("La orden está anulada");
    const b = req.body || {};
    const documento = String(b.documento ?? orden.documento ?? "").trim() || null;
    const fechaFactura = documento ? (b.fecha_factura || orden.fecha_factura || hoyISO()) : null;
    const empresa = "empresa" in b ? empresaValida(b.empresa) : orden.empresa;
    if (documento && !empresa) throw new ErrorNegocio("Indica qué empresa compra (Kenott o Tactics): el IVA de la factura se descuenta en esa empresa");
    let vence = b.fecha_vencimiento || null;
    if (!vence && fechaFactura) vence = await vencimientoDe(orden.proveedor_id, fechaFactura, t);
    const tipo = ["contado", "credito_empresa", "credito_proveedor"].includes(b.tipo_pago) ? b.tipo_pago : orden.tipo_pago;
    // Pasa a crédito proveedor: se quitan los pagos automáticos y vuelve a Por pagar
    if (tipo === "credito_proveedor" && orden.tipo_pago !== "credito_proveedor") await OrdenCompra.quitarPagosAutomaticos(orden, t);
    const cambiaEmpresa = empresa !== orden.empresa;
    await orden.update({ documento, fecha_factura: fechaFactura, empresa, fecha_vencimiento: vence || orden.fecha_vencimiento, tipo_pago: tipo }, { transaction: t });
    // Factura repartida entre ventas: es una sola factura, así que la empresa que compra cambia en todas sus compras
    if (cambiaEmpresa && orden.factura_grupo) {
      await OrdenCompra.update({ empresa }, { where: { factura_grupo: orden.factura_grupo, id: { [Op.ne]: orden.id }, estado: { [Op.ne]: "anulada" } }, transaction: t });
    }
    return orden;
  });
  res.json({ ok: true, data: oc });
});

// POST /api/ordenes-compra/:id/anular
const anularOrden = handler(async (req, res) => {
  const oc = await sequelize.transaction(async (t) => {
    const orden = await OrdenCompra.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!orden) throw new ErrorNegocio("Orden no encontrada", 404);
    if (orden.estado === "anulada") throw new ErrorNegocio("La orden ya está anulada");
    if (orden.estado !== "borrador" && !require("../middlewares/auth").esGerencia(req)) throw new ErrorNegocio("Anular una compra recibida lo hace gerencia: usa \"Solicitar a gerencia\"", 403);
    await OrdenCompra.quitarPagosAutomaticos(orden, t); // el pago automático (contado / crédito empresa) se va con la compra
    if (Number(orden.monto_pagado) > 0) throw new ErrorNegocio("La orden tiene pagos registrados a mano. Elimínalos antes de anular.");
    await orden.update({ estado: "anulada" }, { transaction: t });
    if (req.body?.motivo) await require("../services/precios").registrar({ usuario: firma(req), tabla: "ordenes_compra", registro_id: orden.id, campo: "estado", antes: "recibida", despues: "anulada", motivo: `${orden.numero}: ${String(req.body.motivo).slice(0, 300)}` }, t);
    return orden;
  });
  res.json({ ok: true, data: oc });
});

// DELETE /api/ordenes-compra/:id   -> solo borradores
const eliminarOrden = handler(async (req, res) => {
  const oc = await OrdenCompra.findByPk(req.params.id);
  if (!oc) throw new ErrorNegocio("Orden no encontrada", 404);
  if (oc.estado !== "borrador") throw new ErrorNegocio("Solo se pueden eliminar borradores. Usa 'Anular'.");
  await oc.destroy();
  res.json({ ok: true, message: "Orden eliminada" });
});

// POST /api/ordenes-compra/:id/pagos   { monto, fecha, medio, nota }
const registrarPago = handler(async (req, res) => {
  const resultado = await sequelize.transaction(async (t) => {
    const orden = await OrdenCompra.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!orden) throw new ErrorNegocio("Orden no encontrada", 404);
    if (orden.estado === "anulada") throw new ErrorNegocio("No se puede pagar una orden anulada");
    // Factura repartida entre ventas: el pago se reparte entre sus compras (se paga la factura completa)
    if (orden.factura_grupo) {
      const grupo = await OrdenCompra.findAll({ where: { factura_grupo: orden.factura_grupo, estado: { [Op.ne]: "anulada" } }, order: [["id", "ASC"]], transaction: t, lock: t.LOCK.UPDATE });
      const monto = Number(req.body.monto);
      const saldoG = grupo.reduce((s, o) => s + Number(o.total) - Number(o.monto_pagado), 0);
      if (!(monto > 0)) throw new ErrorNegocio("Monto inválido");
      if (monto > saldoG + 0.5) throw new ErrorNegocio(`El monto supera el saldo de la factura (${Math.round(saldoG)})`);
      let resto = monto; const pagos = [];
      for (const [k, o] of grupo.entries()) {
        const saldo = Number(o.total) - Number(o.monto_pagado);
        if (saldo <= 0.5) continue;
        const parte = k === grupo.length - 1 ? resto : Math.min(resto, Math.round(monto * saldo / saldoG));
        if (parte <= 0) continue;
        resto -= parte;
        pagos.push(await Pago.create({ tipo: "pago", orden_compra_id: o.id, monto: parte, fecha: req.body.fecha || new Date(), medio: req.body.medio || "transferencia",
          nota: [req.body.nota, `factura ${o.documento} repartida (${grupo.map((x) => x.numero).join(" + ")})`].filter(Boolean).join(" · "), creado_por: firma(req) }, { transaction: t }));
        const pagado = Number(o.monto_pagado) + parte;
        await o.update({ monto_pagado: pagado, estado_pago: estadoPago(pagado, o.total) }, { transaction: t });
      }
      return { orden, pago: pagos[0], pagos };
    }
    const monto = Number(req.body.monto);
    const saldo = Number(orden.total) - Number(orden.monto_pagado);
    if (!(monto > 0)) throw new ErrorNegocio("Monto inválido");
    if (monto > saldo + 0.5) throw new ErrorNegocio(`El monto supera el saldo pendiente (${Math.round(saldo)})`);
    const pago = await Pago.create({
      tipo: "pago", orden_compra_id: orden.id, monto,
      fecha: req.body.fecha || new Date(), medio: req.body.medio || "transferencia", nota: req.body.nota,
      creado_por: firma(req),
    }, { transaction: t });
    const pagado = Number(orden.monto_pagado) + monto;
    await orden.update({ monto_pagado: pagado, estado_pago: estadoPago(pagado, orden.total) }, { transaction: t });
    return { orden, pago };
  });
  res.status(201).json({ ok: true, data: resultado });
});

// POST /api/ordenes-compra/:id/nota-credito  { folio, fecha, neto, iva, total, motivo }
const notaCreditoCompra = handler(async (req, res) => {
  const o = await OrdenCompra.findByPk(req.params.id);
  if (!o) throw new ErrorNegocio("Compra no encontrada", 404);
  const b = req.body || {};
  const folio = String(b.folio || "").trim();
  if (!folio) throw new ErrorNegocio("Indica el N° de la nota de crédito");
  const neto = Math.round(Number(b.neto) || 0);
  const iva = b.iva !== "" && b.iva != null ? Math.round(Number(b.iva) || 0) : Math.round(neto * 0.19);
  const total = Math.round(Number(b.total) || neto + iva);
  if (!(total > 0)) throw new ErrorNegocio("Indica el monto de la nota de crédito");
  if (total > Number(o.total) + 1) throw new ErrorNegocio("La nota de crédito no puede ser mayor que la compra");
  const NC = require("../models/NotaCreditoCompra");
  const nc = await NC.create({ orden_id: o.id, folio, fecha: /^\d{4}-\d{2}-\d{2}$/.test(b.fecha || "") ? b.fecha : new Date().toISOString().slice(0, 10),
    empresa: o.empresa, neto, iva, total, motivo: String(b.motivo || "").trim().slice(0, 250) || null, creado_por: firma(req) });
  await require("../services/precios").registrar({ usuario: firma(req), tabla: "ordenes_compra", registro_id: o.id, campo: "nota_credito", despues: `NC ${folio} ${total}`, motivo: nc.motivo || "Nota de crédito del proveedor" });
  res.status(201).json({ ok: true, data: nc });
});

// DELETE /api/ordenes-compra/:id/nota-credito/:ncId
const quitarNotaCreditoCompra = handler(async (req, res) => {
  const NC = require("../models/NotaCreditoCompra");
  const nc = await NC.findOne({ where: { id: req.params.ncId, orden_id: req.params.id } });
  if (!nc) throw new ErrorNegocio("Nota de crédito no encontrada", 404);
  await nc.destroy();
  await require("../services/precios").registrar({ usuario: firma(req), tabla: "ordenes_compra", registro_id: Number(req.params.id), campo: "nota_credito", antes: `NC ${nc.folio}`, despues: "quitada", motivo: "Se quitó la nota de crédito" });
  res.json({ ok: true });
});

// POST /api/ordenes-compra/:id/linea/:k  { accion: "modificar" | "no_vino" | "quitar", cantidad, factor, precio, no_vino, motivo }
// Corrige un solo producto de una compra ya registrada (también compras antiguas): cantidad de la factura, presentación
// ("1 de la factura = N"), precio; lo que no vino vuelve a "por comprar"; quitar un producto que no corresponde.
// Recalcula la compra (neto, IVA, total, pagos automáticos), el costo de la venta y el precio de ese proveedor en el catálogo.
// Mover una línea (toda o una parte) a otra venta, a otra compra de la misma factura o a inventario; o cambiarla a otro producto
async function moverOCambiar(req, b, k, motivo, firma_) {
  const Producto = require("../models/Producto");
  return sequelize.transaction(async (t) => {
    const o = await OrdenCompra.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!o) throw new ErrorNegocio("Compra no encontrada", 404);
    if (o.estado === "anulada") throw new ErrorNegocio("La compra está anulada");
    const items = [...(o.items || [])];
    const it = items[k];
    if (!it) throw new ErrorNegocio("Producto no encontrado en la compra");
    const tocadas = new Set([o.venta_id].filter(Boolean));
    let texto = "";
    if (b.accion === "otro_producto") {
      const p = await Producto.findByPk(Number(b.producto_id), { transaction: t });
      if (!p) throw new ErrorNegocio("Elige el producto correcto del catálogo");
      if (Number(p.id) === Number(it.producto_id)) throw new ErrorNegocio("Es el mismo producto");
      items[k] = { ...it, producto_id: p.id, nombre: p.nombre, codigo: p.codigo, unidad: p.unidad || it.unidad, antes: `${it.nombre} (N° ${it.codigo || it.producto_id})` };
      await o.update({ items }, { transaction: t });
      // El precio de la factura sale del producto equivocado y pasa al correcto
      if (o.documento && it.producto_id) {
        await sequelize.query(`DELETE FROM precios_proveedor WHERE producto_id = :pid AND upper(trim(proveedor)) = upper(trim(:prov)) AND documento ILIKE :doc`,
          { replacements: { pid: it.producto_id, prov: o.proveedor_nombre || "", doc: `%${String(o.documento).replace(/[%_]/g, "")}%` }, transaction: t });
        const viejo = await Producto.findByPk(it.producto_id, { transaction: t });
        if (viejo) await require("../services/precios").recalcular(viejo, { t, usuario: firma_, motivo: `${o.numero}: era otro producto` });
        await require("./facturaCompraController").precioDesdeFactura(p, { proveedor: o.proveedor_nombre, precio: Number(it.precio), fecha: o.fecha_factura || o.fecha, documento: o.documento,
          cantidad: Number(it.cantidad), unidad: p.unidad, descripcion: it.descripcion_proveedor || it.nombre, origen: "proveedor", usuario: firma_, motivo: `${o.numero}: era otro producto`, confirmado: "corrección: era otro producto" }, t);
      }
      texto = `${it.nombre} era otro producto → N° ${p.codigo} ${p.nombre}`;
    } else {
      const n = Math.min(Number(it.cantidad), Number(b.cantidad) > 0 ? Number(b.cantidad) : Number(it.cantidad));
      const d = b.destino || {};
      const neto = Math.round(n * Number(it.precio) * 100) / 100;
      const ivaP = Number(o.subtotal) > 0 ? Math.round(neto * Number(o.iva) / Number(o.subtotal)) : Math.round(neto * 0.19);
      // Destino
      const grupo = o.factura_grupo || `F${o.id}`;
      const mismaFactura = { estado: { [Op.ne]: "anulada" }, id: { [Op.ne]: o.id }, [Op.or]: [{ factura_grupo: grupo }, ...(o.documento ? [{ documento: o.documento, proveedor_id: o.proveedor_id }] : [])] };
      let dest = null;
      if (d.tipo === "orden") {
        dest = await OrdenCompra.findOne({ where: { ...mismaFactura, id: Number(d.orden_id) }, transaction: t, lock: t.LOCK.UPDATE });
        if (!dest) throw new ErrorNegocio("Elige una compra de la misma factura");
      } else if (d.tipo === "venta" || d.tipo === "inventario") {
        const vid = d.tipo === "venta" ? Number(d.venta_id) : null;
        if (d.tipo === "venta") { const v = await Venta.findByPk(vid, { transaction: t }); if (!v) throw new ErrorNegocio("Elige la venta"); if (vid === Number(o.venta_id)) throw new ErrorNegocio("Es la misma venta"); }
        dest = await OrdenCompra.findOne({ where: { ...mismaFactura, ...(d.tipo === "venta" ? { venta_id: vid } : { destino: "inventario" }) }, transaction: t, lock: t.LOCK.UPDATE });
        if (!dest) {
          const v2 = vid ? await Venta.findByPk(vid, { transaction: t, attributes: ["id", "empresa"] }) : null;
          const vOrigen = d.tipo === "inventario" && o.venta_id ? (await Venta.findByPk(o.venta_id, { transaction: t, attributes: ["numero"] }))?.numero : null;
          dest = await OrdenCompra.create({ proveedor_id: o.proveedor_id, proveedor_nombre: o.proveedor_nombre, venta_id: vid, fecha: o.fecha, empresa: o.empresa || v2?.empresa || null,
            items: [], subtotal: 0, iva: 0, total: 0, documento: o.documento, fecha_factura: o.fecha_factura, estado: o.estado, fecha_recepcion: o.fecha_recepcion, fecha_vencimiento: o.fecha_vencimiento,
            factura_grupo: grupo, tipo_pago: o.tipo_pago, destino: d.tipo === "inventario" ? "inventario" : null,
            notas: d.tipo === "inventario" ? `📦 Para inventario · movido desde ${o.numero}${vOrigen ? ` (sobrante de ${vOrigen})` : ""}` : `Movido desde ${o.numero} (misma factura)`, creado_por: firma_ }, { transaction: t });
          await dest.update({ numero: numeroOC(dest.id) }, { transaction: t });
          const DC = require("../models/DocumentoCompra");
          for (const doc of await DC.findAll({ where: { orden_id: o.id }, transaction: t })) await DC.create({ orden_id: dest.id, folio: doc.folio, fecha: doc.fecha, monto: doc.monto, nombre_archivo: doc.nombre_archivo, mime: doc.mime, datos: doc.datos, creado_por: firma_, tipo: doc.tipo }, { transaction: t });
        }
      } else throw new ErrorNegocio("Elige a dónde va");
      if (!o.factura_grupo) await o.update({ factura_grupo: grupo }, { transaction: t });
      if (!dest.factura_grupo) await dest.update({ factura_grupo: grupo }, { transaction: t });
      await OrdenCompra.quitarPagosAutomaticos(o, t);
      await OrdenCompra.quitarPagosAutomaticos(dest, t);
      await o.reload({ transaction: t }); await dest.reload({ transaction: t });
      // Sale de esta compra
      const resto = Number(it.cantidad) - n;
      const nuevosO = resto > 0.0001 ? items.map((x, i) => (i === k ? { ...x, cantidad: Math.round(resto * 1000) / 1000 } : x)) : items.filter((_, i) => i !== k);
      await o.update({ items: nuevosO, subtotal: Number(o.subtotal) - neto, iva: Number(o.iva) - ivaP, total: Number(o.total) - neto - ivaP, ...(nuevosO.length ? {} : { estado: "anulada", notas: `${o.notas ? o.notas + " · " : ""}Sin productos: todo se movió a ${dest.numero}` }) }, { transaction: t, hooks: !!nuevosO.length });
      // Entra a la otra
      const its2 = [...(dest.items || [])];
      const j = its2.findIndex((x) => Number(x.producto_id) === Number(it.producto_id) && Math.abs(Number(x.precio) - Number(it.precio)) < 0.01);
      if (j >= 0) its2[j] = { ...its2[j], cantidad: Math.round((Number(its2[j].cantidad) + n) * 1000) / 1000 };
      else its2.push({ ...it, cantidad: n });
      await dest.update({ items: its2, subtotal: Number(dest.subtotal) + neto, iva: Number(dest.iva) + ivaP, total: Number(dest.total) + neto + ivaP }, { transaction: t });
      if (dest.venta_id) tocadas.add(dest.venta_id);
      texto = `${it.nombre}: ${n} de ${it.cantidad} → ${dest.numero}${d.tipo === "inventario" ? " (inventario)" : ""}`;
    }
    await require("../services/precios").registrar({ usuario: firma_, tabla: "ordenes_compra", registro_id: o.id, campo: "items", antes: null, despues: null, motivo: `${o.numero}: ${texto}${motivo ? ` · ${motivo}` : ""}`.slice(0, 480) }, t);
    for (const vid of tocadas) { const v = await Venta.findByPk(vid, { transaction: t }); if (v) await require("../models/HistorialVenta").anotar(v, "paso", `Corrigió ${o.numero}: ${texto}`, req, t, motivo || null); }
    // La venta que recibe lo movido: lo que ya tenía pedido en una orden borrador sale de ahí (no queda dos veces)
    for (const vid of tocadas) if (Number(vid) !== Number(o.venta_id) || o.estado === "recibida") await require("../services/reconciliar").reconciliarPedidos(vid, t, `llegó en ${o.numero}`);
    await o.reload({ transaction: t });
    return { texto, antes: { total: 0 }, despues: { total: Math.round(Number(o.total)) } };
  });
}

const modificarLinea = handler(async (req, res) => {
  const b = req.body || {};
  if (["otro_producto", "mover"].includes(b.accion)) {
    if (!String(b.motivo || "").trim()) throw new ErrorNegocio("Escribe el motivo (queda en el historial)");
    const r = await moverOCambiar(req, b, Number(req.params.k), String(b.motivo).trim(), firma(req));
    return res.json({ ok: true, data: r });
  }
  const k = Number(req.params.k);
  const motivo = String(b.motivo || "").trim();
  const firma_ = require("../middlewares/auth").firma(req);
  const out = await sequelize.transaction(async (t) => {
    const o = await OrdenCompra.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!o) throw new ErrorNegocio("Compra no encontrada", 404);
    if (o.estado === "anulada") throw new ErrorNegocio("La compra está anulada");
    const items = [...(o.items || [])];
    const it = items[k];
    if (!it) throw new ErrorNegocio("Producto no encontrado en la compra");
    const antesNeto = Number(it.cantidad) * Number(it.precio);
    let nuevo = null; let noVino = null; let texto = "";
    if (b.accion === "quitar") {
      texto = `quitó ${it.nombre} (${it.cantidad} × $${Math.round(Number(it.precio))})`;
    } else if (b.accion === "no_vino") {
      const n = Number(b.no_vino);
      if (!(n > 0) || n > Number(it.cantidad)) throw new ErrorNegocio(`Indica cuántos no vinieron (máximo ${it.cantidad})`);
      nuevo = { ...it, cantidad: Number(it.cantidad) - n };
      noVino = { producto_id: it.producto_id, nombre: it.nombre, cantidad: n, pedido: Number(it.cantidad) };
      texto = `${it.nombre}: no vinieron ${n} (queda ${nuevo.cantidad})`;
    } else {
      const cant = Number(b.cantidad); const factor = Number(b.factor) > 0 ? Number(b.factor) : 1; const precio = Number(b.precio);
      if (!(cant > 0) || !(precio >= 0)) throw new ErrorNegocio("Indica la cantidad y el precio de la factura");
      nuevo = { ...it, cantidad: Math.round(cant * factor * 1000) / 1000, precio: Math.round(precio / factor * 100) / 100,
        ...(factor !== 1 ? { presentacion: `${cant} × ${factor} ${it.unidad || ""} a $${Math.round(precio).toLocaleString("es-CL")}`.trim() } : {}) };
      texto = `${it.nombre}: ${it.cantidad} × $${Math.round(Number(it.precio))} → ${factor !== 1 ? `${cant} × ${factor} = ` : ""}${nuevo.cantidad} × $${nuevo.precio}`;
    }
    const nuevos = nuevo && nuevo.cantidad > 0 ? items.map((x, n) => (n === k ? nuevo : x)) : items.filter((_, n) => n !== k);
    const delta = Math.round(antesNeto - (nuevo ? nuevo.cantidad * nuevo.precio : 0));
    const ivaD = Number(o.subtotal) > 0 ? Math.round(delta * Number(o.iva) / Number(o.subtotal)) : Math.round(delta * 0.19);
    const antes = { subtotal: Math.round(Number(o.subtotal)), total: Math.round(Number(o.total)) };
    if (delta) await OrdenCompra.quitarPagosAutomaticos(o, t);
    await o.reload({ transaction: t });
    const cambios = { items: nuevos, ...(delta ? { subtotal: Number(o.subtotal) - delta, iva: Number(o.iva) - ivaD, total: Number(o.total) - delta - ivaD } : {}) };
    if (noVino) cambios.no_vinieron = [...(o.no_vinieron || []).filter((x) => Number(x.producto_id) !== Number(it.producto_id)), noVino];
    await o.update(cambios, { transaction: t, hooks: !!delta }); // con cambio de monto: contado / crédito empresa vuelve a quedar pagada por el total
    await o.reload({ transaction: t });
    if (Number(o.monto_pagado) > Number(o.total)) await OrdenCompra.update({ monto_pagado: Number(o.total), estado_pago: "pagada" }, { where: { id: o.id }, transaction: t, hooks: false });
    // Costo de la línea en la venta y precio de este proveedor en el catálogo
    if (nuevo && b.accion === "modificar" && it.producto_id) {
      if (o.venta_id) {
        const v = await Venta.findByPk(o.venta_id, { transaction: t, lock: t.LOCK.UPDATE });
        if (v) {
          const vi = (v.items || []).map((x) => (Number(x.producto_id) === Number(it.producto_id) ? { ...x, costo: nuevo.precio } : x));
          await v.update({ items: vi, costo_total: Math.round(require("../services/cuadroCompra").costoItems(vi)) }, { transaction: t });
        }
      }
      if (o.documento) await sequelize.query(`UPDATE precios_proveedor SET precio = :p WHERE producto_id = :pid AND upper(trim(proveedor)) = upper(trim(:prov)) AND documento ILIKE :doc`,
        { replacements: { p: nuevo.precio, pid: it.producto_id, prov: o.proveedor_nombre || "", doc: `%${String(o.documento).replace(/[%_]/g, "")}%` }, transaction: t });
      if (Number(b.factor) > 1) await require("../services/presentaciones").aprender({ proveedor: o.proveedor_nombre, codigo_proveedor: it.codigo_proveedor || null, descripcion: it.descripcion_proveedor || it.nombre, producto_id: it.producto_id, factor: Number(b.factor), usuario: firma_ }, t).catch(() => {});
    }
    await require("../services/precios").registrar({ usuario: firma_, tabla: "ordenes_compra", registro_id: o.id, campo: "items", antes: `${antes.subtotal} neto / ${antes.total} total`, despues: `${Math.round(Number(o.subtotal))} neto / ${Math.round(Number(o.total))} total`, motivo: `${o.numero}: ${texto}${motivo ? ` · ${motivo}` : ""}`.slice(0, 480) }, t);
    if (o.venta_id) { const v = await Venta.findByPk(o.venta_id, { transaction: t }); if (v) await require("../models/HistorialVenta").anotar(v, "paso", `Corrigió ${o.numero}: ${texto}`, req, t, motivo || null); }
    return { orden: o, texto, antes, despues: { subtotal: Math.round(Number(o.subtotal)), total: Math.round(Number(o.total)) } };
  });
  if (b.accion === "modificar") {
    const it = (out.orden.items || [])[k];
    const prod = it?.producto_id ? await require("../models/Producto").findByPk(it.producto_id) : null;
    if (prod) await require("../services/precios").recalcular(prod, { usuario: firma_, motivo: `Corrección de ${out.orden.numero}` }).catch(() => {});
  }
  res.json({ ok: true, data: { texto: out.texto, antes: out.antes, despues: out.despues } });
});

// GET /api/ordenes-compra/panel   Recuadros de arriba de Compras:
// ventas (cuántas en cada etapa, sin montos) · costo de materiales realizado vs proyectado · cómo se pagaron las compras del mes
const panel = handler(async (req, res) => {
  // ?mes=YYYY-MM: solo las ventas de ese mes (fecha de la venta) y las compras con factura de ese mes; sin mes: todo
  const mesQ = /^\d{4}-\d{2}$/.test(req.query.mes || "") ? req.query.mes : null;
  const rango = mesQ ? (() => { const [y, m] = mesQ.split("-").map(Number); return [`${mesQ}-01`, `${mesQ}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`]; })() : null;
  const ventas = await Venta.findAll({ where: { estado: { [Op.ne]: "anulada" }, ...(rango ? { fecha: { [Op.between]: rango } } : {}) }, attributes: ["id", "etapa", "items", "costo_total"], raw: true });
  const etapas = { registrada: 0, aceptada: 0, lista: 0, despachada: 0, entregada: 0 };
  for (const v of ventas) if (v.etapa in etapas) etapas[v.etapa]++;
  const out = { mes: mesQ, ventas: { total: ventas.length, ...etapas } };
  if (require("../middlewares/auth").veCostos(req)) {
    // Ventas en curso (sin entregar): lo comprado (recibido, neto) vs lo proyectado (costo de todas sus líneas)
    const enCurso = mesQ ? ventas : ventas.filter((v) => v.etapa !== "entregada"); // de un mes: todas sus ventas
    const ids = enCurso.map((v) => v.id);
    const recibidas = ids.length ? await OrdenCompra.findAll({ where: { venta_id: ids, estado: "recibida" }, attributes: ["subtotal"], raw: true }) : [];
    const stockDe = require("../services/cuadroCompra").stockDe;
    let sinPrecio = 0;
    for (const v of enCurso) for (const it of v.items || []) if (!it.complemento_de && !(Number(it.costo) > 0) && stockDe(it) < Number(it.cantidad)) sinPrecio++;
    out.costo = { ventas: enCurso.length, todas: !!mesQ, realizado: Math.round(recibidas.reduce((a, o) => a + Number(o.subtotal), 0)),
      proyectado: Math.round(enCurso.reduce((a, v) => a + Number(v.costo_total || 0), 0)), sin_precio: sinPrecio };
    // Compras recibidas del mes (con IVA), según cómo se pagaron; las del inventario aparte
    const hoy = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
    const mes = mesQ || hoy.slice(0, 7);
    const [y2, m2] = mes.split("-").map(Number);
    const delMes = await OrdenCompra.findAll({ where: { estado: "recibida", fecha_factura: { [Op.between]: [`${mes}-01`, `${mes}-${String(new Date(y2, m2, 0).getDate()).padStart(2, "0")}`] } }, attributes: ["total", "tipo_pago", "destino"], raw: true });
    const pago = { credito_empresa: 0, contado: 0, credito_proveedor: 0, inventario: 0 };
    for (const o of delMes) { const k = o.destino === "inventario" ? "inventario" : o.tipo_pago in pago ? o.tipo_pago : "contado"; pago[k] += Number(o.total); }
    for (const k of Object.keys(pago)) pago[k] = Math.round(pago[k]);
    out.pago = { mes, ...pago, total: Object.values(pago).reduce((a, b) => a + b, 0) };
  }
  res.json({ ok: true, data: out });
});

// POST /api/ordenes-compra/:id/adjuntar  (archivo) — adjuntar el PDF o la foto de la factura a una compra que quedó sin archivo
const adjuntarArchivo = handler(async (req, res) => {
  const o = await OrdenCompra.findByPk(req.params.id);
  if (!o) throw new ErrorNegocio("Compra no encontrada", 404);
  if (!req.file) throw new ErrorNegocio("Falta el archivo");
  const DC = require("../models/DocumentoCompra");
  const d = await DC.create({ orden_id: o.id, folio: o.documento || null, fecha: o.fecha_factura || null, monto: o.total, nombre_archivo: req.file.originalname.slice(0, 200), mime: req.file.mimetype || "application/octet-stream", datos: req.file.buffer, creado_por: firma(req) });
  await require("../services/precios").registrar({ usuario: firma(req), tabla: "ordenes_compra", registro_id: o.id, campo: "archivo", despues: d.nombre_archivo, motivo: "Se adjuntó el archivo de la factura" });
  res.json({ ok: true, data: { id: d.id } });
});

// POST /api/ordenes-compra/:id/unir  { con_id, motivo } — dos compras de la misma factura y la misma venta quedan en una
const unirCompras = handler(async (req, res) => {
  const out = await sequelize.transaction(async (t) => {
    const a = await OrdenCompra.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    const b = await OrdenCompra.findByPk(Number(req.body?.con_id), { transaction: t, lock: t.LOCK.UPDATE });
    if (!a || !b || a.id === b.id) throw new ErrorNegocio("Compra no encontrada", 404);
    if ([a.estado, b.estado].includes("anulada")) throw new ErrorNegocio("Una de las compras está anulada");
    const mismaFactura = (a.factura_grupo && a.factura_grupo === b.factura_grupo) || (a.documento && a.documento === b.documento && a.proveedor_id === b.proveedor_id);
    if (!mismaFactura) throw new ErrorNegocio("Solo se unen compras de la misma factura");
    if (Number(a.venta_id || 0) !== Number(b.venta_id || 0)) throw new ErrorNegocio("Solo se unen compras de la misma venta");
    await OrdenCompra.quitarPagosAutomaticos(a, t); await OrdenCompra.quitarPagosAutomaticos(b, t);
    await a.reload({ transaction: t }); await b.reload({ transaction: t });
    if (Number(b.monto_pagado) > 0) throw new ErrorNegocio(`${b.numero} tiene pagos registrados: quítalos antes de unir`);
    const items = [...(a.items || [])];
    for (const it of b.items || []) {
      const j = items.findIndex((x) => Number(x.producto_id) === Number(it.producto_id) && Math.abs(Number(x.precio) - Number(it.precio)) < 0.01);
      if (j >= 0) items[j] = { ...items[j], cantidad: Math.round((Number(items[j].cantidad) + Number(it.cantidad)) * 1000) / 1000 };
      else items.push(it);
    }
    const nv = [...(a.no_vinieron || []), ...(b.no_vinieron || [])];
    await a.update({ items, subtotal: Number(a.subtotal) + Number(b.subtotal), iva: Number(a.iva) + Number(b.iva), total: Number(a.total) + Number(b.total), no_vinieron: nv.length ? nv : null }, { transaction: t });
    await b.update({ estado: "anulada", notas: `${b.notas ? b.notas + " · " : ""}Unida a ${a.numero}` }, { transaction: t, hooks: false });
    const motivo = String(req.body?.motivo || "misma factura y misma venta").slice(0, 300);
    await require("../services/precios").registrar({ usuario: firma(req), tabla: "ordenes_compra", registro_id: a.id, campo: "items", antes: b.numero, despues: a.numero, motivo: `Se unió ${b.numero} a ${a.numero}: ${motivo}` }, t);
    if (a.venta_id) { const v = await Venta.findByPk(a.venta_id, { transaction: t }); if (v) await require("../models/HistorialVenta").anotar(v, "paso", `Se unió ${b.numero} a ${a.numero} (misma factura)`, req, t, motivo); }
    return { numero: a.numero, unida: b.numero };
  });
  res.json({ ok: true, data: out });
});

// GET /api/ordenes-compra/revision — todas las ventas abiertas: productos cubiertos de más, factura repetida en dos compras,
// compra recibida sin factura con los mismos productos que otra (posible compra repetida). Para no revisar venta por venta.
const revision = handler(async (req, res) => {
  const ventas = await Venta.findAll({ where: { estado: { [Op.ne]: "anulada" } }, attributes: ["id", "numero", "cliente_nombre", "items", "etapa"], order: [["id", "DESC"]] });
  const ordenes = await OrdenCompra.findAll({ where: { estado: { [Op.ne]: "anulada" }, venta_id: ventas.map((v) => v.id) }, attributes: ["id", "numero", "venta_id", "proveedor_id", "proveedor_nombre", "documento", "estado", "items", "subtotal", "factura_grupo"] });
  const CC = require("../services/cuadroCompra");
  const folio = (d) => String(d || "").replace(/[^0-9A-Z]/gi, "").replace(/^0+/, "").toUpperCase();
  const out = [];
  for (const v of ventas) {
    const os = ordenes.filter((o) => o.venta_id === v.id);
    if (!os.length) continue;
    const avisos = [];
    const est = CC.estadoLineas(v.items || [], os);
    est.forEach((e, k) => { if (e.sobra > 0) avisos.push({ tipo: "sobra", texto: `${(v.items[k].descripcion_cliente || v.items[k].nombre)}: llegaron ${e.llego_total} de ${Math.round((e.llego_total - e.sobra) * 1000) / 1000}` }); });
    const rec = os.filter((o) => o.estado !== "borrador");
    for (let i = 0; i < rec.length; i++) for (let j = i + 1; j < rec.length; j++) {
      const a = rec[i], b = rec[j];
      if (folio(a.documento) && folio(a.documento) === folio(b.documento)) avisos.push({ tipo: "misma_factura", texto: `${a.numero} y ${b.numero}: misma factura ${a.documento} en dos compras` });
      const pa = new Set((a.items || []).map((x) => Number(x.producto_id))); const pb = (b.items || []).map((x) => Number(x.producto_id));
      const comunes = pb.filter((x) => pa.has(x)).length; const mayor = Math.max(pa.size, pb.length);
      if (mayor && comunes >= Math.ceil(mayor * 0.6) && !(folio(a.documento) && folio(a.documento) === folio(b.documento)))
        avisos.push({ tipo: "repetida", texto: `${a.numero} (${a.proveedor_nombre}${a.documento ? ` F ${a.documento}` : ", sin factura"}) y ${b.numero} (${b.proveedor_nombre}${b.documento ? ` F ${b.documento}` : ", sin factura"}): mismos productos` });
    }
    if (avisos.length) out.push({ venta_id: v.id, numero: v.numero, cliente: v.cliente_nombre, etapa: v.etapa, avisos });
  }
  res.json({ ok: true, data: out });
});

// POST /api/ordenes-compra/:id/volver-pedida { motivo } — se dio por recibida por error y aún no llega: vuelve a "pedida" (borrador)
const volverPedida = handler(async (req, res) => {
  const motivo = String(req.body?.motivo || "").trim();
  if (!motivo) throw new ErrorNegocio("Escribe el motivo");
  const o = await sequelize.transaction(async (t) => {
    const oc = await OrdenCompra.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!oc) throw new ErrorNegocio("Compra no encontrada", 404);
    if (oc.estado !== "recibida") throw new ErrorNegocio("Solo una compra recibida puede volver a pedida");
    const DC = require("../models/DocumentoCompra");
    if (oc.documento || (await DC.count({ where: { orden_id: oc.id }, transaction: t }))) throw new ErrorNegocio("Esta compra ya tiene factura: para corregirla usa ✎ Modificar o Deshacer registro");
    await OrdenCompra.quitarPagosAutomaticos(oc, t);
    await oc.reload({ transaction: t });
    if (Number(oc.monto_pagado) > 0) throw new ErrorNegocio("Tiene pagos registrados: quítalos antes");
    await oc.update({ estado: "borrador", fecha_recepcion: null, no_vinieron: null }, { transaction: t, hooks: false });
    await require("../services/precios").registrar({ usuario: firma(req), tabla: "ordenes_compra", registro_id: oc.id, campo: "estado", antes: "recibida", despues: "borrador", motivo: `${oc.numero}: ${motivo.slice(0, 300)}` }, t);
    if (oc.venta_id) { const v = await Venta.findByPk(oc.venta_id, { transaction: t }); if (v) await require("../models/HistorialVenta").anotar(v, "paso", `${oc.numero} volvió a pedida (aún no llega)`, req, t, motivo); }
    return oc;
  });
  res.json({ ok: true, data: { numero: o.numero } });
});

module.exports = {
  volverPedida, moverOCambiar, revision, unirCompras, adjuntarArchivo, panel, modificarLinea, notaCreditoCompra, quitarNotaCreditoCompra,
  asignarVenta, registrarFactura, datosRepartir, repartir,
  getOrdenes, getOrden, crearOrden, actualizarOrden, recibirOrden, anularOrden, eliminarOrden, registrarPago,
};
