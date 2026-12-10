// Finanzas y Control: los números de cada venta (vendido, comprado, gastos, utilidad real o estimada)
// y la ficha de una venta para gerencia (cobro, compras con avisos, solicitudes, documentos pendientes).
const { Op } = require("sequelize");
const sequelize = require("../../config/database");

const hoyISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
const diasEntre = (a, b) => (a && b ? Math.round((new Date(`${String(b).slice(0, 10)}T12:00:00`) - new Date(`${String(a).slice(0, 10)}T12:00:00`)) / 864e5) : null);
const EN_COMPRA = ["registrada", "aceptada"];

// Valores de varias ventas a la vez: { [venta_id]: { vendido, comprado, pedido, falta, inventario, costo, gastos, utilidad, pct, estimado } }
async function valoresVentas(ventas) {
  const ids = ventas.map((v) => v.id);
  const out = {};
  if (!ids.length) return out;
  const [ocs] = await sequelize.query(`SELECT venta_id, estado, SUM(subtotal)::float AS neto, array_agg(id) AS ids FROM ordenes_compra
    WHERE venta_id IN (:ids) AND estado <> 'anulada' GROUP BY venta_id, estado`, { replacements: { ids } });
  const [ncs] = await sequelize.query(`SELECT o.venta_id, SUM(n.neto)::float AS neto FROM notas_credito_compra n JOIN ordenes_compra o ON o.id = n.orden_id
    WHERE o.venta_id IN (:ids) AND o.estado = 'recibida' GROUP BY o.venta_id`, { replacements: { ids } }).catch(() => [[]]);
  const [gas] = await sequelize.query(`SELECT venta_id, SUM(monto - COALESCE(iva, 0))::float AS neto, COUNT(*)::int AS n FROM gastos WHERE venta_id IN (:ids) GROUP BY venta_id`, { replacements: { ids } });
  const nc = new Map(ncs.map((x) => [x.venta_id, x.neto || 0]));
  const g = new Map(gas.map((x) => [x.venta_id, x]));
  for (const v of ventas) {
    const tasa = Number(v.subtotal) > 0 && Number(v.total) > 0 ? Number(v.total) / Number(v.subtotal) : 1.19;
    const vendido = Math.round((Number(v.subtotal) || 0) - (Number(v.nc_total) || 0) / tasa);
    const mias = ocs.filter((o) => o.venta_id === v.id);
    const comprado = Math.round(mias.filter((o) => o.estado === "recibida").reduce((a, o) => a + (o.neto || 0), 0) - (nc.get(v.id) || 0));
    const pedido = Math.round(mias.filter((o) => o.estado !== "recibida").reduce((a, o) => a + (o.neto || 0), 0));
    const inventario = Math.round((v.items || []).reduce((s, x) => s + (x.stock?.inventario ? Number(x.stock.cantidad) * (Number(x.stock.costo_unit) || 0) : 0), 0));
    const enCompra = EN_COMPRA.includes(v.etapa) && v.estado !== "anulada";
    // Lo que falta comprar: el costo cotizado menos lo ya comprado/pedido/sacado de bodega (solo mientras está en compra)
    const falta = enCompra ? Math.max(0, Math.round((Number(v.costo_total) || 0) - comprado - pedido - inventario)) : 0;
    const costo = comprado + pedido + falta + inventario;
    const gastos = Math.round(g.get(v.id)?.neto || 0);
    const utilidad = vendido - costo - gastos;
    out[v.id] = { vendido, comprado, pedido, falta, inventario, costo, gastos, n_gastos: g.get(v.id)?.n || 0, utilidad,
      pct: vendido ? Math.round((utilidad / vendido) * 1000) / 10 : 0, costo_cotizado: Math.round(Number(v.costo_total) || 0),
      estimado: enCompra || pedido > 0 };
  }
  return out;
}

// En qué está la venta, en una línea (lo mismo que ven Comercial y Operativo)
function enQueEsta(v, valores, avance, saldo, hoy) {
  if (v.estado === "anulada") return "Anulada";
  const partes = [];
  if (v.etapa === "registrada") partes.push("Nueva: Operativo debe aceptarla");
  else if (v.etapa === "aceptada") partes.push(`En compra${avance?.pct != null ? ` ${avance.pct}%` : ""}`);
  else if (v.etapa === "lista") partes.push("Material listo, por salir");
  else if (v.etapa === "despachada") partes.push("Despachada, falta que el cliente reciba");
  else if (v.etapa === "entregada") partes.push("Entregada");
  partes.push(v.estado_factura === "facturada" ? "facturada" : v.estado_factura === "parcial" ? "facturada en parte" : "falta facturar");
  if (saldo > 0.5) {
    const d = diasEntre(hoy, v.fecha_vencimiento);
    partes.push(v.fecha_vencimiento ? (d < 0 ? `pago VENCIDO hace ${-d} día(s)` : `pago pendiente, vence ${String(v.fecha_vencimiento).split("-").reverse().join("-")} (${d === 0 ? "hoy" : `en ${d} días`})`) : "pago pendiente");
  } else partes.push("pagada");
  return partes.join(" · ");
}

async function fichaFinanzas(ventaId) {
  const Venta = require("../models/Venta");
  const OrdenCompra = require("../models/OrdenCompra");
  const Gasto = require("../models/Gasto");
  const Pago = require("../models/Pago");
  const Factura = require("../models/Factura");
  const Solicitud = require("../models/SolicitudGerencia");
  const { getParametros } = require("./parametros");
  const v = await Venta.findByPk(ventaId);
  if (!v) return null;
  const hoy = hoyISO();
  const params = await getParametros();
  const [pagos, facturas, ordenes, gastos, respaldoMap] = await Promise.all([
    Pago.findAll({ where: { venta_id: v.id }, order: [["fecha", "ASC"], ["id", "ASC"]] }),
    Factura.findAll({ where: { venta_id: v.id }, order: [["fecha", "ASC"], ["id", "ASC"]] }),
    OrdenCompra.findAll({ where: { venta_id: v.id }, order: [["id", "ASC"]] }),
    // De una venta anulada se muestran los gastos que pasaron a gastos generales como pérdida
    Gasto.findAll({ where: v.estado === "anulada" ? { [Op.or]: [{ venta_id: v.id }, { origen: require("./ventaAnulada").origenPerdida(v.numero) }] } : { venta_id: v.id }, order: [["fecha", "ASC"], ["id", "ASC"]] }),
    require("./respaldoVenta").respaldos([v]),
  ]);
  const respaldo = respaldoMap.get(v.id) || {};
  // Documentos de la venta (OC del cliente, facturas, guías, recepciones…): se ven y se adjuntan desde la ficha
  const documentos = await require("../models/DocumentoVenta").findAll({ where: { venta_id: v.id }, attributes: ["id", "tipo", "folio", "fecha", "nombre_archivo", "recepcionada", "recepcion_fecha"], order: [["id", "ASC"]], raw: true });
  const valores = (await valoresVentas([v]))[v.id];
  const activas = ordenes.filter((o) => o.estado !== "anulada");
  const cc = require("./cuadroCompra");
  const avance = cc.avanceCompras(v.items, activas.map((o) => o.toJSON()));
  const saldo = Math.max(0, Number(v.total) - Number(v.nc_total || 0) - Number(v.monto_pagado || 0));

  // --- Compras: resumen por orden + avisos ---
  const avisosCompras = [];
  const lineas = cc.estadoLineas(v.items || [], activas.map((o) => o.toJSON()));
  lineas.forEach((l, n) => {
    const it = (v.items || [])[n];
    if (l.sobra > 0) avisosCompras.push({ tipo: "doble", texto: `«${it?.nombre}»: llegó ${l.llego_total} y la venta pide ${it?.cantidad}. Sobran ${l.sobra}: revisa si se compró dos veces o si va a bodega.` });
  });
  const digitos = (x) => String(x || "").replace(/\D/g, "");
  const conDoc = activas.filter((o) => digitos(o.documento));
  if (conDoc.length) {
    const otras = await OrdenCompra.findAll({ where: { estado: { [Op.ne]: "anulada" }, documento: { [Op.ne]: null }, id: { [Op.notIn]: conDoc.map((o) => o.id) } }, attributes: ["id", "numero", "documento", "proveedor_nombre", "venta_id", "total"] });
    for (const o of conDoc) {
      const dup = otras.find((x) => digitos(x.documento) === digitos(o.documento) && String(x.proveedor_nombre || "").toUpperCase() === String(o.proveedor_nombre || "").toUpperCase());
      if (dup) avisosCompras.push({ tipo: "factura", orden_id: o.id, texto: `Factura ${o.documento} de ${o.proveedor_nombre} está en ${o.numero} y también en ${dup.numero}: posible factura subida dos veces.` });
    }
    for (let i = 0; i < conDoc.length; i++) for (let j = i + 1; j < conDoc.length; j++) {
      const a = conDoc[i], b = conDoc[j];
      if (a.proveedor_nombre === b.proveedor_nombre && Math.abs(Number(a.total) - Number(b.total)) < 2 && digitos(a.documento) !== digitos(b.documento))
        avisosCompras.push({ tipo: "factura", orden_id: b.id, texto: `${a.numero} y ${b.numero} de ${a.proveedor_nombre} tienen el mismo total (${Math.round(a.total).toLocaleString("es-CL")}): revisa que no sea la misma compra.` });
    }
  }
  for (const o of activas) if (o.estado === "recibida" && !digitos(o.documento)) avisosCompras.push({ tipo: "sin_factura", orden_id: o.id, texto: `${o.numero} (${o.proveedor_nombre}) llegó sin N° de factura: no suma crédito de IVA.` });
  const ESTADO_OC = { borrador: "en borrador (aún no se pide)", enviada: "pedida al proveedor, esperando que llegue", parcial: "llegó en parte", recibida: "recibida" };
  const compras = ordenes.map((o) => ({ id: o.id, numero: o.numero, proveedor: o.proveedor_nombre, documento: o.documento, fecha: o.fecha_factura || o.fecha,
    neto: Math.round(Number(o.subtotal) || 0), total: Math.round(Number(o.total) || 0), estado: o.estado, estado_texto: o.estado === "anulada" ? "anulada" : ESTADO_OC[o.estado] || o.estado,
    estado_pago: o.estado_pago, empresa: o.empresa, destino: o.destino }));

  // --- Gastos con avisos ---
  const DocumentoCompra = require("../models/DocumentoCompra");
  const conArchivo = gastos.length ? new Set((await DocumentoCompra.findAll({ where: { gasto_id: gastos.map((x) => x.id) }, attributes: ["gasto_id"], raw: true })).map((d) => d.gasto_id)) : new Set();
  const avisosGastos = [];
  const listaGastos = gastos.map((x) => {
    const neto = Math.round(Number(x.monto) - Number(x.iva || 0));
    const avisos = [];
    if (valores.vendido > 0 && neto > valores.vendido * 0.25) avisos.push(`es el ${Math.round((neto / valores.vendido) * 100)}% de la venta`);
    if (gastos.some((y) => y.id !== x.id && Math.round(Number(y.monto)) === Math.round(Number(x.monto)))) avisos.push("mismo monto que otro gasto: ¿repetido?");
    if (!conArchivo.has(x.id) && !String(x.comprobante || "").trim()) avisos.push("sin documento de respaldo");
    if (avisos.length) avisosGastos.push({ gasto_id: x.id, texto: `Gasto ${x.descripcion || x.tipo} (${neto.toLocaleString("es-CL")}): ${avisos.join(" · ")}.` });
    return { ...x.toJSON(), neto, con_documento: conArchivo.has(x.id) || !!String(x.comprobante || "").trim(), avisos };
  });

  // --- Solicitudes (de la venta o de sus compras), sincronizadas con Comercial y Operativo ---
  const sols = await Solicitud.findAll({ where: { [Op.or]: [{ venta_id: v.id }, ...(ordenes.length ? [{ orden_id: ordenes.map((o) => o.id) }] : [])] }, order: [["id", "DESC"]], limit: 30 });
  const ACCIONES = require("../controllers/solicitudesController").ACCIONES || {};

  // --- Avisos de la venta ---
  const avisos = [];
  const d = v.fecha_vencimiento ? diasEntre(hoy, v.fecha_vencimiento) : null;
  if (saldo > 0.5 && d != null && d < 0) avisos.push({ nivel: "danger", texto: `Cobro vencido hace ${-d} día(s): saldo ${Math.round(saldo).toLocaleString("es-CL")}.` });
  if (["lista", "despachada", "entregada"].includes(v.etapa) && v.estado_factura !== "facturada") avisos.push({ nivel: "warn", texto: "Falta emitir la factura (Comercial)." });
  for (const f of respaldo.faltan || []) avisos.push({ nivel: "warn", texto: `Falta documento de entrega: ${f}.` });
  const minimo = Number(params.margen_minimo) || 0;
  if (valores.vendido > 0 && minimo && valores.pct < minimo) avisos.push({ nivel: "warn", texto: `Margen ${valores.estimado ? "estimado " : ""}${String(valores.pct).replace(".", ",")}%: bajo el mínimo de ${String(minimo).replace(".", ",")}%.` });
  if (respaldo.gerencia && !respaldo.gerencia.cerrada) avisos.push({ nivel: "info", texto: "Venta completada: pendiente tu revisión final (dar por cerrada)." });

  // Avisos que gerencia ya marcó "OK, revisado" (se guardan en la venta, como los de documentos)
  const clave = (t) => `ff#${require("crypto").createHash("md5").update(String(t)).digest("hex").slice(0, 10)}`;
  const revisados = new Set((v.avisos_quitados || []).map((a) => a.clave));
  const conClave = (lista) => lista.map((a) => ({ ...a, clave: clave(a.texto) })).filter((a) => !revisados.has(a.clave));
  const nRevisados = (v.avisos_quitados || []).filter((a) => String(a.clave).startsWith("ff#")).length;
  const pagosJ = pagos.map((p) => p.toJSON());
  const ultimoPago = pagosJ.map((p) => p.fecha).sort().pop() || null;
  const fechas = {
    venta: v.fecha, factura: facturas.filter((f) => f.tipo !== "nota_credito").map((f) => f.fecha).sort()[0] || null,
    salida: v.despacho_fecha || null, entrega: v.entrega_fecha || null, pago: saldo <= 0.5 ? ultimoPago : null, vence: v.fecha_vencimiento,
  };
  const fin = fechas.pago || hoy;
  return {
    venta: { id: v.id, numero: v.numero, cliente: v.cliente_nombre, empresa: v.empresa, fecha: v.fecha, etapa: v.etapa, estado: v.estado, estado_pago: v.estado_pago,
      estado_factura: v.estado_factura, total: Math.round(Number(v.total)), nc_total: Math.round(Number(v.nc_total || 0)), monto_pagado: Math.round(Number(v.monto_pagado || 0)), saldo: Math.round(saldo),
      orden_compra_cliente: v.orden_compra_cliente, id_solicitud: v.id_solicitud, cotizacion_id: v.cotizacion_id || null, items: (v.items || []).length },
    documentos,
    en_que_esta: enQueEsta(v, valores, avance, saldo, hoy), avance, valores, fechas,
    dias: { ejecucion: diasEntre(v.fecha, fin), terminada: !!fechas.pago, vence_en: saldo > 0.5 ? d : null },
    cobros: pagosJ, facturas: facturas.map((f) => ({ numero: f.numero, fecha: f.fecha, monto: Math.round(Number(f.monto)), tipo: f.tipo })),
    apta_factoring: respaldo.apta_factoring || [], gerencia: respaldo.gerencia || null,
    compras, avisos_compras: conClave(avisosCompras), gastos: listaGastos, avisos_gastos: conClave(avisosGastos), avisos_revisados: nRevisados,
    solicitudes: sols.map((s) => ({ ...s.toJSON(), accion_texto: ACCIONES[s.accion] || s.accion })), avisos: conClave(avisos),
  };
}

module.exports = { valoresVentas, fichaFinanzas, diasEntre };
