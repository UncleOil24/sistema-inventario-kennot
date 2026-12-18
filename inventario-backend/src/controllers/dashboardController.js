const { Op, fn, col, literal } = require("sequelize");
const sequelize = require("../../config/database");
const Venta = require("../models/Venta");
const OrdenCompra = require("../models/OrdenCompra");
const Producto = require("../models/Producto");
const Cotizacion = require("../models/Cotizacion");
const cacheInicio = require("../services/cacheInicio");
const Pago = require("../models/Pago");
const Gasto = require("../models/Gasto");
const { handler } = require("../services/erp");
const { calcularCobranza, suspenderMorosos } = require("../services/cobranza");
const { calcularPorPagar, calcularIva } = require("../services/porPagar");
const { esAdmin, tieneRol } = require("../middlewares/auth");
const { SQL_AVISO } = require("../services/precios");
const { getParametros } = require("../services/parametros");
const { wherePorSeguir } = require("./cotizacionesController");
const Licitacion = require("../models/Licitacion");
const { visible, fichaUrl, aplicarRelevanciaMinima } = require("../services/mercadoPublico");

const n = (v) => Math.round(Number(v) || 0);
const ymd = (d) => d.toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
const claveMes = (fecha) => (fecha instanceof Date ? ymd(fecha) : String(fecha)).slice(0, 7); // "2026-10"
// Primer día del mes, "delta" meses antes/después del mes actual EN CHILE ("2026-10-01").
// Ojo: el servidor (Render) corre en UTC; con new Date(año, mes, 1) el 1 de octubre se convertía al 30 de septiembre.
const primerDiaMes = (delta = 0) => {
  const [y, m] = ymd(new Date()).split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 10);
};

// GET /api/dashboard?meses=6
const getDashboard = handler(async (req, res) => {
  // Inicio de un área (comercial u operativo): solo se calcula lo de esa área (sin series, cobranza de
  // Finanzas, IVA ni pagos a proveedores), que es lo pesado. El Resumen de Finanzas pide todo (sin "area").
  const area = ["comercial", "operativo"].includes(req.query.area) ? req.query.area : null;
  const ligero = !!area;
  const claveCache = `${req.usuario?.id}|${req.usuario?.rol}|${area || "todo"}|${req.query.meses || 6}`;
  if (req.query.fresco !== "1") {
    const enCache = cacheInicio.leer(claveCache);
    if (enCache) return res.json({ ok: true, data: enCache });
  }
  const meses = Math.min(Math.max(Number(req.query.meses) || 6, 1), 24);
  const hoy = new Date();
  const inicioMes = primerDiaMes(0);
  const inicioSerie = primerDiaMes(-(meses - 1));
  const hoyStr = ymd(hoy);

  await Cotizacion.update({ estado: "vencida", motivo_estado: "Venció su validez" }, { where: { estado: "cotizacion", fecha_validez: { [Op.lt]: hoyStr } } });
  const params = await getParametros();
  await aplicarRelevanciaMinima(params).catch((e) => console.error("relevancia mínima:", e.message));
  const limAntiguo = new Date(); limAntiguo.setMonth(limAntiguo.getMonth() - (Number(params.meses_precio_antiguo) || 6));
  const licNuevas = (await Licitacion.findAll({
    where: { estado_interno: "nueva", [Op.or]: [{ fecha_cierre: null }, { fecha_cierre: { [Op.gte]: new Date() } }] },
    order: [["prioridad", "DESC"], ["fecha_cierre", "ASC"]],
    attributes: ["codigo", "nombre", "organismo", "unidad", "comuna", "region", "fecha_cierre", "monto_estimado", "items", "createdAt", "fuente", "prioridad", "relevancia", "motivo_relevancia"],
  })).filter((l) => visible(l, params));
  const porSeguir = await Cotizacion.findAll({ where: await wherePorSeguir(), order: [["fecha", "ASC"]], limit: 50,
    attributes: ["id", "numero", "cliente", "nombre_cotizacion", "fecha", "fecha_validez", "ultimo_contacto", "proximo_contacto", "subtotal"] });

  const [ventasPeriodo, comprasPeriodo, gastosPeriodo, cotizaciones, pagosMes, porCobrar, porPagar, ventasActivas, ocsVenta, catalogo] = await Promise.all([
    ligero ? [] : Venta.findAll({ where: { estado: "emitida", fecha: { [Op.gte]: inicioSerie } }, order: [["fecha", "DESC"], ["id", "DESC"]] }),
    ligero ? [] : OrdenCompra.findAll({ where: { estado: "recibida", fecha_recepcion: { [Op.gte]: inicioSerie } }, attributes: ["fecha_recepcion", "subtotal"] }),
    ligero ? [] : Gasto.findAll({ where: { fecha: { [Op.gte]: inicioSerie } }, attributes: ["fecha", "monto", "iva", "tipo", "venta_id"] }),
    ligero ? [] : Cotizacion.findAll({ attributes: ["estado", "total", "subtotal", "createdAt"] }),
    ligero ? [] : Pago.findAll({ where: { fecha: { [Op.gte]: inicioMes } }, attributes: ["tipo", [fn("SUM", col("monto")), "total"]], group: ["tipo"], raw: true }),
    ligero ? [] : Venta.findAll({
      where: { estado: "emitida", estado_pago: { [Op.ne]: "pagada" } },
      attributes: ["id", "numero", "cliente_nombre", "fecha", "fecha_vencimiento", "total", "monto_pagado"],
      order: [[literal("fecha_vencimiento IS NULL"), "ASC"], ["fecha_vencimiento", "ASC"]],
    }),
    ligero ? [] : OrdenCompra.findAll({
      where: { estado: "recibida", estado_pago: { [Op.ne]: "pagada" } },
      attributes: ["id", "numero", "proveedor_nombre", "fecha_vencimiento", "total", "monto_pagado"],
    }),
    // En curso: todo lo no entregado, más lo entregado que aún no tiene factura completa (para "Por facturar")
    Venta.findAll({ where: { estado: "emitida", [Op.or]: [{ etapa: { [Op.ne]: "entregada" } }, { estado_factura: { [Op.ne]: "facturada" } }] }, attributes: ["id", "numero", "cliente_nombre", "fecha", "subtotal", "total", "etapa", "estado_factura", "monto_facturado", "orden_compra_cliente", "despacho_fecha", "lista_fecha"], order: [["id", "ASC"]], limit: 500 }),
    OrdenCompra.findAll({ where: { venta_id: { [Op.ne]: null }, estado: { [Op.ne]: "anulada" } }, attributes: ["venta_id", "estado"], raw: true }),
    ligero ? {} : sequelize.query(`SELECT COUNT(*)::int AS productos,
        COUNT(*) FILTER (WHERE precio_compra IS NULL OR precio_compra <= 0)::int AS sin_precio,
        COUNT(*) FILTER (WHERE ${SQL_AVISO})::int AS con_aviso,
        COUNT(*) FILTER (WHERE confirmado)::int AS confirmados,
        COUNT(*) FILTER (WHERE precio_compra > 0 AND fecha_precio < :lim)::int AS antiguos
      FROM productos WHERE activo`, { plain: true, replacements: { lim: ymd(limAntiguo) } }),
  ]);

  // --- Serie mensual: ventas, costo, margen, gastos, utilidad y compras ---
  const serie = [];
  for (let i = meses - 1; i >= 0; i--) {
    serie.push({ mes: primerDiaMes(-i).slice(0, 7), ventas: 0, costo: 0, margen: 0, gastos: 0, utilidad: 0, compras: 0, cantidad: 0, estimadas: 0 });
  }
  const idx = new Map(serie.map((s, i) => [s.mes, i]));
  // Costo real de las ventas con el material ya comprado (compras recibidas − notas de crédito + gastos de la venta, sin IVA);
  // las que siguen comprando van con el costo cotizado y se marcan como estimado
  const conMaterial = ventasPeriodo.filter((v) => ["lista", "despachada", "entregada"].includes(v.etapa)).map((v) => v.id);
  const real = new Map();
  if (!ligero && conMaterial.length) {
    const [filas] = await sequelize.query(`SELECT v.id,
        COALESCE((SELECT SUM(o.subtotal) FROM ordenes_compra o WHERE o.venta_id = v.id AND o.estado = 'recibida'), 0)::float
        - COALESCE((SELECT SUM(n.neto) FROM notas_credito_compra n JOIN ordenes_compra o ON o.id = n.orden_id WHERE o.venta_id = v.id), 0)::float
        + COALESCE((SELECT SUM(g.monto - COALESCE(g.iva, 0)) FROM gastos g WHERE g.venta_id = v.id), 0)::float AS costo
      FROM ventas v WHERE v.id IN (:ids)`, { replacements: { ids: conMaterial } });
    for (const f of filas) real.set(f.id, Number(f.costo));
    // Lo que salió de la bodega (inventario) también es costo de la venta, igual que en el cuadro de compra
    for (const v of ventasPeriodo) if (real.has(v.id)) real.set(v.id, real.get(v.id) + (v.items || []).reduce((s, x) => s + (x.stock?.inventario ? Number(x.stock.cantidad) * (Number(x.stock.costo_unit) || 0) : 0), 0));
  }
  const desvios = [];
  for (const v of ventasPeriodo) {
    const s = serie[idx.get(claveMes(v.fecha))];
    if (!s) continue;
    const tasa = Number(v.subtotal) > 0 ? Number(v.total) / Number(v.subtotal) : 1.19;
    s.ventas += Number(v.subtotal) - Number(v.nc_total || 0) / tasa; // menos notas de crédito que rebajan la venta
    const r = real.get(v.id);
    if (r != null && r > 0) {
      s.costo += r;
      const dif = r - Number(v.costo_total);
      if (Math.abs(dif) > Math.max(5000, Number(v.costo_total) * 0.05)) desvios.push({ id: v.id, numero: v.numero, cliente: v.cliente_nombre, cotizado: n(v.costo_total), real: n(r), diferencia: n(dif) });
    } else { s.costo += Number(v.costo_total); s.estimadas = (s.estimadas || 0) + 1; }
    s.cantidad += 1;
  }
  for (const oc of comprasPeriodo) {
    const s = serie[idx.get(claveMes(oc.fecha_recepcion))];
    if (s) s.compras += Number(oc.subtotal);
  }
  // Gastos sin IVA (el IVA de las facturas se recupera como crédito); los de una venta con costo real ya van en su costo
  for (const g of gastosPeriodo) {
    if (g.venta_id && real.has(g.venta_id) && real.get(g.venta_id) > 0) continue;
    const s = serie[idx.get(claveMes(g.fecha))];
    if (s) s.gastos += Number(g.monto) - Number(g.iva || 0);
  }
  serie.forEach((s) => {
    s.margen = s.ventas - s.costo;
    s.utilidad = s.margen - s.gastos;
    ["ventas", "costo", "margen", "gastos", "utilidad", "compras"].forEach((k) => (s[k] = n(s[k])));
  });
  const mesActual = serie[serie.length - 1];

  // --- Top productos del período (por venta neta) ---
  const top = new Map();
  for (const v of ventasPeriodo) {
    for (const it of v.items) {
      const t = top.get(it.producto_id) || { producto_id: it.producto_id, nombre: it.nombre, cantidad: 0, venta: 0, margen: 0 };
      t.cantidad += Number(it.cantidad);
      t.venta += Number(it.precio) * Number(it.cantidad);
      t.margen += (Number(it.precio) - Number(it.costo || 0)) * Number(it.cantidad);
      top.set(it.producto_id, t);
    }
  }
  const topProductos = [...top.values()]
    .sort((a, b) => b.venta - a.venta).slice(0, 8)
    .map((t) => ({ ...t, venta: n(t.venta), margen: n(t.margen) }));

  // --- Cuentas por cobrar / pagar ---
  const saldo = (d) => Number(d.total) - Number(d.monto_pagado);
  const vencida = (d) => d.fecha_vencimiento && d.fecha_vencimiento < hoyStr;
  const cxc = {
    total: n(porCobrar.reduce((s, v) => s + saldo(v), 0)),
    vencido: n(porCobrar.filter(vencida).reduce((s, v) => s + saldo(v), 0)),
    documentos: porCobrar.length,
    detalle: porCobrar.slice(0, 10).map((v) => ({
      id: v.id, numero: v.numero, nombre: v.cliente_nombre, vence: v.fecha_vencimiento, saldo: n(saldo(v)), vencida: !!vencida(v),
    })),
  };
  const cxp = {
    total: n(porPagar.reduce((s, o) => s + saldo(o), 0)),
    vencido: n(porPagar.filter(vencida).reduce((s, o) => s + saldo(o), 0)),
    documentos: porPagar.length,
  };

  // --- Ventas en curso: por aceptar, por comprar, por confirmar, por facturar, por despachar ---
  const conOC = new Set(ocsVenta.map((o) => o.venta_id));
  const sinRecibir = new Set(ocsVenta.filter((o) => o.estado !== "recibida").map((o) => o.venta_id));
  const porAceptar = ventasActivas.filter((v) => v.etapa === "registrada");
  const porComprar = ventasActivas.filter((v) => ["registrada", "aceptada"].includes(v.etapa) && !conOC.has(v.id));
  const porConfirmar = ventasActivas.filter((v) => v.etapa === "aceptada" && conOC.has(v.id) && !sinRecibir.has(v.id));
  // Todo lo que Operativo ya movió (productos listos, despachada o entregada) y aún no tiene factura completa
  const porFacturar = ventasActivas.filter((v) => ["lista", "despachada", "entregada"].includes(v.etapa) && v.estado_factura !== "facturada");
  const porDespachar = ventasActivas.filter((v) => v.etapa === "lista");
  const porEntregar = ventasActivas.filter((v) => v.etapa === "despachada");

  // --- Caja del mes ---
  const sumaTipo = (tipo) => n(pagosMes.find((p) => p.tipo === tipo)?.total);
  const caja = { cobros: sumaTipo("cobro"), pagos: sumaTipo("pago") };
  caja.neto = caja.cobros - caja.pagos;

  // --- Cotizaciones del período: emitidas, ganadas, perdidas, vencidas ---
  const delPeriodo = cotizaciones.filter((c) => ymd(new Date(c.createdAt)) >= inicioSerie && c.estado !== "borrador");
  const por = (e) => delPeriodo.filter((c) => c.estado === e);
  const monto = (l) => n(l.reduce((s, c) => s + Number(c.subtotal), 0));
  const abiertas = cotizaciones.filter((c) => c.estado === "cotizacion");
  const ganadas = por("aceptada").length;
  const cerradas = ganadas + por("rechazada").length + por("vencida").length;
  const cotizacionesKpi = {
    emitidas: delPeriodo.length, monto_emitido: monto(delPeriodo),
    ganadas, monto_ganado: monto(por("aceptada")),
    rechazadas: por("rechazada").length, monto_rechazado: monto(por("rechazada")),
    vencidas: por("vencida").length, monto_vencido: monto(por("vencida")),
    conversion: cerradas ? Math.round((ganadas / cerradas) * 100) : 0,
    abiertas: abiertas.length, monto_abierto: monto(abiertas),
    borradores: cotizaciones.filter((c) => c.estado === "borrador").length,
  };

  // --- Qué hacer hoy: acciones concretas, lo más urgente primero ---
  // urgencia: 0 = hoy/vencido, 1 = pronto, 2 = cuando se pueda
  const admin = esAdmin(req) && !ligero;
  const operativo = tieneRol(req, "operativo") && (!area || area === "operativo");
  const comercial = (tieneRol(req, "comercial") || req.usuario?.rol === "usuario") && (!area || area === "comercial");
  const dias = (d) => (d ? Math.round((new Date(`${String(d).slice(0, 10)}T12:00:00`) - new Date(`${hoyStr}T12:00:00`)) / 864e5) : null);
  const cuando = (dd) => (dd === 0 ? "hoy" : dd === 1 ? "mañana" : dd < 0 ? `hace ${-dd} día(s)` : `en ${dd} días`);
  const tareas = [];
  let ivaResumen = null;
  const [ocBorrador, cotPorVencer] = await Promise.all([
    operativo ? OrdenCompra.findAll({ where: { estado: "borrador" }, attributes: ["id", "numero", "proveedor_nombre", "fecha", "subtotal", "venta_id"], order: [["fecha", "ASC"]], limit: 200 }) : [],
    Cotizacion.findAll({ where: { estado: "cotizacion", fecha_validez: { [Op.between]: [hoyStr, ymd(new Date(Date.now() + 3 * 864e5))] } }, attributes: ["id", "numero", "cliente", "fecha_validez", "empresa"], order: [["fecha_validez", "ASC"]], limit: 10 }),
  ]);
  // Oportunidades abiertas que cierran hoy o mañana y aún no se cotizan (nuevas o ya revisadas)
  const diaChile = (d) => new Date(d).toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
  const manana = ymd(new Date(Date.now() + 864e5));
  const porCerrar = comercial ? (await Licitacion.findAll({
    where: { estado_interno: ["nueva", "revisada", "cotizada"], fecha_cierre: { [Op.gte]: new Date(), [Op.lte]: new Date(Date.now() + 2 * 864e5) } },
    order: [["fecha_cierre", "ASC"]], attributes: ["codigo", "nombre", "organismo", "fecha_cierre", "monto_estimado", "fuente", "region", "comuna", "relevancia", "prioridad", "estado_interno", "descarte_auto"],
  })).filter((l) => visible(l, params) && [hoyStr, manana].includes(diaChile(l.fecha_cierre))) : [];
  for (const l of porCerrar) {
    const esHoy = diaChile(l.fecha_cierre) === hoyStr;
    tareas.push({ tipo: "oportunidad", urgencia: 0, texto: l.estado_interno === "cotizada" ? `Postular "${l.nombre}" (ya está cotizada: confirma el envío)` : `Cotizar "${l.nombre}"`, cierre: l.fecha_cierre, detalle: `${l.organismo || ""} · ${l.codigo} · cierra ${esHoy ? "hoy" : "mañana"} ${new Date(l.fecha_cierre).toLocaleTimeString("es-CL", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit" })}`, monto: l.monto_estimado ? n(l.monto_estimado) : null, monto_label: "monto", descartar: l.codigo, vista: "licitaciones", id: l.codigo, boton: "Ver oportunidad" });
  }
  const yaEnTarea = new Set(porCerrar.map((l) => l.codigo));
  const otrasNuevas = licNuevas.filter((l) => !yaEnTarea.has(l.codigo)).length;
  if (comercial && otrasNuevas) tareas.push({ tipo: "oportunidad", urgencia: 1, texto: `Revisar ${otrasNuevas} oportunidad(es) nueva(s) de Mercado Público`, detalle: "Compra Ágil y licitaciones que calzan con lo que vendemos", vista: "licitaciones", boton: "Revisar" });
  // Cobranza por área (traspaso financiero 3.4): Comercial avisa antes del vencimiento y recuerda la morosidad
  // temprana; Finanzas (gerencia) ve la morosidad crítica (crédito suspendido), el IVA y los márgenes bajos.
  if (comercial || admin) {
    await suspenderMorosos();
    const cob = await calcularCobranza();
    const avisoDias = Number(params.dias_aviso_vencimiento) || 5;
    const pesosTxt = (x) => `$${n(x).toLocaleString("es-CL")}`;
    if (comercial) {
      for (const d of cob.documentos.filter((x) => !x.provisorio && x.dias_vencida != null && x.dias_vencida <= 0 && x.dias_vencida >= -avisoDias).slice(0, 8)) {
        tareas.push({ tipo: "avisar_cobro", urgencia: 1, texto: `Factura de ${d.numero} (${d.cliente || "cliente"}) vence ${cuando(-d.dias_vencida)}`, detalle: `${pesosTxt(d.saldo)} · confirma con el cliente que esté en pago`, vista: "ventas", id: d.id, boton: "Ver venta" });
      }
      for (const d of cob.documentos.filter((x) => x.tramo === "temprana").slice(0, 8)) {
        const c = cob.clientes.find((x) => x.cliente_id === d.cliente_id);
        tareas.push({ tipo: "recordar_cobro", urgencia: 0, texto: `Recordar el pago de ${d.numero} a ${d.cliente || "cliente"}`, detalle: `${pesosTxt(d.saldo)} · ${d.dias_vencida} día(s) vencida${c?.contacto_finanzas ? ` · ${c.contacto_finanzas}` : ""}`, vista: "ventas", id: d.id, boton: "Ver venta" });
      }
    }
    if (admin) {
      for (const c of cob.clientes.filter((x) => ["critica", "incobrable"].includes(x.peor_tramo)).slice(0, 8)) {
        tareas.push({ tipo: "moroso", urgencia: 0, texto: `${c.cliente}: ${pesosTxt(c.vencido)} vencido hace ${c.max_dias} días`, detalle: c.peor_tramo === "incobrable" ? "Más de 90 días: decidir cobranza externa o castigo" : `Morosidad crítica · crédito ${c.estado_credito === "suspendido" ? "suspendido" : "activo"}`, vista: "cobranza", boton: "Ver cobranza" });
      }
      // Resumen de IVA para el Inicio de gerencia: cuándo vence y cuánto (por empresa)
      try {
        const iv = await calcularIva();
        ivaResumen = { fecha: cob.iva.fecha, dias: cob.iva.dias, empresas: ["kenott", "tactics"].map((e) => { const m = iv.empresas[e]?.meses.find((x) => x.vence === cob.iva.fecha); return m ? { empresa: e, mes: m.nombre, a_pagar: Math.round(m.a_pagar || 0), pagado: !!m.pagado } : null; }).filter(Boolean) };
      } catch { /* sin resumen */ }
      // IVA: aviso 5 días antes y el día anterior, por empresa y con el monto calculado (lo confirma el contador)
      if (cob.iva.dias <= 5) {
        const iva = await calcularIva();
        for (const e of ["kenott", "tactics"]) {
          const m = iva.empresas[e]?.meses.find((x) => x.vence === cob.iva.fecha);
          if (!m || m.pagado) continue;
          tareas.push({ tipo: "iva", urgencia: cob.iva.dias <= 1 ? 0 : 1, texto: `Pagar el IVA de ${m.nombre} de ${e === "kenott" ? "Kenott" : "Tactics"}: ${m.a_pagar > 0 ? pesosTxt(m.a_pagar) : "sin pago (queda remanente)"}`, detalle: `Vence ${cuando(cob.iva.dias)} (${new Date(`${cob.iva.fecha}T12:00:00`).toLocaleDateString("es-CL")}) · cálculo del sistema, confirmar con el contador`, vista: "iva", boton: "Ver IVA" });
        }
      }
      // Proveedores: facturas por vencer y vencidas
      const pp = await calcularPorPagar();
      const avisoProv = Number(params.dias_aviso_pago_proveedor) || 5;
      for (const d of pp.documentos.filter((x) => x.dias_vencida > 0).slice(0, 8)) {
        tareas.push({ tipo: "pagar", urgencia: 0, texto: `Pagar ${d.factura ? `factura ${d.factura}` : d.numero} a ${d.proveedor}`, detalle: `${pesosTxt(d.saldo)} · venció ${cuando(-d.dias_vencida)}${d.empresa ? ` · ${d.empresa === "kenott" ? "Kenott" : "Tactics"}` : ""}`, vista: "por-pagar", boton: "Ver" });
      }
      for (const d of pp.documentos.filter((x) => x.dias_vencida <= 0 && x.dias_vencida >= -avisoProv).slice(0, 8)) {
        tareas.push({ tipo: "pagar", urgencia: 1, texto: `Vence el pago a ${d.proveedor}${d.factura ? ` (factura ${d.factura})` : ""}`, detalle: `${pesosTxt(d.saldo)} · vence ${cuando(-d.dias_vencida)}${d.pronto_pago ? ` · pagando antes del ${new Date(`${d.pronto_pago.hasta}T12:00:00`).toLocaleDateString("es-CL")} ahorras ${pesosTxt(d.pronto_pago.ahorro)}` : ""}`, vista: "por-pagar", boton: "Ver" });
      }
      // Alzas de precio (> 10%) en facturas de compra de los últimos 7 días: volver a cotizar o cambiar de proveedor
      // Precios por revisar (alzas, bajas fuertes, dudosos, primeros precios y productos nuevos de facturas): una sola tarea
      const cola = await require("../services/revisionPrecios").preciosPorRevisar().catch(() => ({ items: [] }));
      if (cola.items.length) {
        tareas.push({ tipo: "alza", urgencia: 2, texto: `${cola.items.length} precio(s) por revisar${cola.pendientes ? ` · ${cola.pendientes} en pendiente` : ""}`,
          detalle: cola.items.slice(0, 3).map((x) => `${x.nombre} (${x.tipo}${x.pct != null ? ` ${x.pct > 0 ? "+" : ""}${x.pct}%` : ""})`).join(" · ") + (cola.items.length > 3 ? ` y ${cola.items.length - 3} más` : ""),
          vista: "catalogo", precios: true, boton: "Revisar lista" });
      }
      // Control: pasos deshechos y facturas quitadas en los últimos 7 días
      const [correcciones] = await sequelize.query(`SELECT h.venta_id, h.tipo, h.texto, h.motivo, h.por, h."createdAt", v.numero FROM historial_venta h
        JOIN ventas v ON v.id = h.venta_id WHERE h.tipo IN ('retroceso', 'factura_quitada') AND h."createdAt" >= NOW() - INTERVAL '7 days' ORDER BY h."createdAt" DESC LIMIT 8`);
      for (const h of correcciones) {
        tareas.push({ tipo: "correccion", urgencia: 1, texto: `${h.tipo === "retroceso" ? "Paso deshecho" : "Factura quitada"} en ${h.numero}`, detalle: `${h.texto} · ${h.por || ""} · motivo: ${h.motivo || "—"}`, vista: "ventas", id: h.venta_id, boton: "Ver venta" });
      }
      const semana = new Date(Date.now() - 7 * 864e5).toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
      for (const v of cob.margen_bajo.filter((x) => String(x.fecha) >= semana).slice(0, 5)) {
        tareas.push({ tipo: "margen", urgencia: 1, texto: `Venta ${v.numero} con margen ${String(v.margen_pct).replace(".", ",")}%`, detalle: `${v.cliente || ""} · bajo el mínimo de ${String(cob.margen_minimo).replace(".", ",")}%`, vista: "ventas", id: v.id, boton: "Ver venta" });
      }
    }
  }
  // Comprar a proveedores
  const oc = (v) => (v.orden_compra_cliente ? ` · OC ${v.orden_compra_cliente}` : "");
  if (comercial) {
    // OC pendiente: se sabe que viene, pero aún no llega
    const ocPend = await Venta.findAll({ where: { oc_pendiente: true, estado: { [Op.ne]: "anulada" } }, attributes: ["id", "numero", "cliente_nombre", "fecha", "total"], order: [["id", "ASC"]], limit: 10, raw: true });
    for (const v of ocPend) tareas.push({ tipo: "oc_pendiente", urgencia: 1, texto: `Registrar la OC de ${v.numero} · ${v.cliente_nombre || "cliente"}`, detalle: `OC pendiente · vendida el ${new Date(`${v.fecha}T12:00:00`).toLocaleDateString("es-CL")} · $${n(v.total).toLocaleString("es-CL")}`, vista: "ventas", id: v.id, boton: "Registrar OC" });
    for (const v of porFacturar.slice(0, 8)) tareas.push({ tipo: "facturar", urgencia: 0, texto: `Facturar ${v.numero} · ${v.cliente_nombre || "cliente"}`, detalle: `${v.estado_factura === "parcial" ? `Falta facturar $${n(Number(v.total) - Number(v.monto_facturado)).toLocaleString("es-CL")}` : `Total $${n(v.total).toLocaleString("es-CL")}`}${oc(v)} · ${v.etapa === "lista" ? "productos listos" : v.etapa === "despachada" ? "ya despachada" : "ya entregada"}`, vista: "ventas", id: v.id, boton: "Facturar" });
  }
  if (operativo) {
    for (const v of porAceptar.slice(0, 8)) tareas.push({ tipo: "aceptar", urgencia: 0, texto: `Aceptar la venta ${v.numero} · ${v.cliente_nombre || "cliente"}`, detalle: `Registrada el ${new Date(`${v.fecha}T12:00:00`).toLocaleDateString("es-CL")}${oc(v)}: revísala y compra`, vista: "ventas", id: v.id, boton: "Ver venta" });
    for (const v of porConfirmar.slice(0, 8)) tareas.push({ tipo: "confirmar", urgencia: 0, texto: `Confirmar ${v.numero}: llegaron todos los productos`, detalle: `${v.cliente_nombre || ""}${oc(v)} · se confirma en el cuadro de compra y queda lista para facturar y despachar`, vista: "ventas", id: v.id, boton: "Abrir" });
    for (const v of porDespachar.slice(0, 8)) tareas.push({ tipo: "despachar", urgencia: v.estado_factura === "sin_factura" ? 1 : 0, texto: `Despachar ${v.numero} · ${v.cliente_nombre || "cliente"}`, detalle: v.estado_factura === "sin_factura" ? "Aún sin factura (Comercial)" : "Facturada: lista para despacho", vista: "ventas", id: v.id, boton: "Despachar" });
    for (const v of porEntregar.slice(0, 8)) tareas.push({ tipo: "entregar", urgencia: 2, texto: `¿Recibió el cliente ${v.numero}?`, detalle: `Despachada el ${new Date(`${v.despacho_fecha}T12:00:00`).toLocaleDateString("es-CL")} · márcala entregada`, vista: "ventas", id: v.id, boton: "Ver" });
    for (const v of porComprar.filter((x) => x.etapa === "aceptada").slice(0, 8)) tareas.push({ tipo: "comprar", urgencia: 0, texto: `Comprar los productos de ${v.numero}`, detalle: `${v.cliente_nombre || ""} · vendida el ${new Date(`${v.fecha}T12:00:00`).toLocaleDateString("es-CL")}`, vista: "ventas", id: v.id, boton: "Ver qué comprar" });
    // Pedidos por recibir: uno por venta (no uno por orden), con los proveedores
    const porVentaOc = new Map();
    for (const o of ocBorrador.filter((o) => dias(o.fecha) <= -2)) { const k = o.venta_id || 0; porVentaOc.set(k, [...(porVentaOc.get(k) || []), o]); }
    const ventasOc = porVentaOc.size ? await Venta.findAll({ where: { id: [...porVentaOc.keys()].filter(Boolean) }, attributes: ["id", "numero", "cliente_nombre", "estado"], raw: true }) : [];
    for (const [vid, os] of porVentaOc) {
      const v = ventasOc.find((x) => x.id === vid);
      if (v && v.estado === "anulada") continue;
      const provs = [...new Set(os.map((o) => o.proveedor_nombre))].join(", ");
      const viejo = Math.min(...os.map((o) => dias(o.fecha)));
      // Borrador de una semana o más: probablemente olvidado (se pidió, se compró en otro lado o sobra)
      const olvidado = viejo <= -7;
      tareas.push(v ? { tipo: "recibir", urgencia: olvidado ? 0 : 1, texto: olvidado ? `${v.numero} · ${v.cliente_nombre || "cliente"}: ⏳ ${os.length} compra(s) en borrador hace ${-viejo} días` : `${v.numero} · ${v.cliente_nombre || "cliente"}: ${os.length} pedido(s) por recibir`,
        detalle: olvidado ? `${provs} · ¿se pidió, se compró en otro lado o se descarta?` : `${provs} · el más antiguo ${cuando(viejo)}`, vista: "ventas", id: v.id, boton: "Gestionar" }
        : { tipo: "recibir", urgencia: 2, texto: `Compras sin venta: ${os.length} por recibir`, detalle: provs, vista: "compras", boton: "Ver compras" });
    }
  }
  // Documentos de entrega por subir (Operativo) y facturas aptas para factoring (Finanzas)
  if ((operativo || admin) && !ligero) {
    const salidas = await Venta.findAll({ where: { estado: "emitida", etapa: ["despachada", "entregada"], estado_pago: { [Op.ne]: "pagada" } }, limit: 200 });
    const resp = await require("../services/respaldoVenta").respaldos(salidas);
    for (const v of salidas) {
      const r = resp.get(v.id);
      if (!r) continue;
      if (operativo && r.faltan.length) tareas.push({ tipo: "respaldo", urgencia: 2, texto: `Subir ${r.faltan.join(", ")} de ${v.numero}`, detalle: `${v.cliente_nombre || ""} · ${v.etapa === "entregada" ? `entregada el ${v.entrega_fecha ? new Date(`${v.entrega_fecha}T12:00:00`).toLocaleDateString("es-CL") : "—"}` : "despachada"} · ${r.forma_texto}`, vista: "ventas", id: v.id, boton: "Subir" });
      // Factoring: se decide a mano en la ficha de la venta (Finanzas), no sale como pendiente
      if (false && admin && r.apta_factoring.length) tareas.push({ tipo: "factoring", urgencia: 2, texto: `${v.numero}: factura ${r.apta_factoring.join(", ")} apta para factoring`, detalle: `${v.cliente_nombre || ""} · por cobrar $${n(Number(v.total) - Number(v.nc_total || 0) - Number(v.monto_pagado)).toLocaleString("es-CL")} · cedible firmada`, vista: "cobranza", boton: "Ver cobranza" });
    }
  }
  if (operativo && !ligero) {
    const nb = await require("../models/DocumentoBandeja").count({ where: { estado: "por_procesar", clase: "compra" } });
    if (nb) tareas.push({ tipo: "bandeja", urgencia: 1, texto: `${nb} documento(s) de compra por procesar`, detalle: "Facturas, boletas y comprobantes subidos a Documentos", vista: "bandeja", boton: "Ver documentos" });
  }
  // Documentos de venta (facturas / guías emitidas) subidos a 📥 Documentos y aún no registrados en su venta
  const gerente = esAdmin(req);
  if (operativo || comercial || gerente) {
    const nv = await require("../models/DocumentoBandeja").count({ where: { estado: "por_procesar", clase: "venta" } });
    if (nv) tareas.push({ tipo: "doc_venta", urgencia: 1, texto: `${nv} documento(s) de venta por registrar`, detalle: "Facturas o guías subidas a Documentos: confirma su venta para registrarlas", vista: "bandeja", boton: "Ver documentos" });
  }
  // Gerencia: solicitudes por aprobar y ventas completadas por revisar (cierre final)
  if (gerente && (!area || area === "finanzas" || area === "operativo" || area === "comercial")) {
    const Solicitud = require("../models/SolicitudGerencia");
    const sols = await Solicitud.findAll({ where: { estado: "pendiente" }, order: [["id", "ASC"]], limit: 30 });
    for (const x of sols) tareas.push({ tipo: "solicitud", urgencia: 0, texto: `Solicitud: ${require("./solicitudesController").ACCIONES[x.accion] || x.accion}${x.referencia ? ` · ${x.referencia}` : ""}`, detalle: `${x.solicitado_por || ""} · ${x.motivo}`, vista: x.orden_id && !x.venta_id ? "compras" : "ventas", id: x.orden_id && !x.venta_id ? x.orden_id : x.venta_id, boton: x.venta_id ? "Revisar en la venta" : "Revisar", solicitud_id: x.id });
    const pagadasEntregadas = await Venta.findAll({ where: { estado: "emitida", etapa: "entregada", estado_pago: "pagada", estado_factura: "facturada", cierre_gerencia: null }, limit: 100 });
    if (pagadasEntregadas.length) tareas.push({ tipo: "revisar", urgencia: 2, texto: `${pagadasEntregadas.length} venta(s) completada(s) por revisar (cierre de gerencia)`, detalle: pagadasEntregadas.slice(0, 6).map((v) => `${v.numero} ${v.cliente_nombre || ""}`).join(" · "), vista: "ventas", id: pagadasEntregadas.length === 1 ? pagadasEntregadas[0].id : null, boton: "Revisar" });
  }
  // Quien pidió algo a gerencia: la respuesta
  if (!gerente && req.usuario) {
    const Solicitud = require("../models/SolicitudGerencia");
    const { firma } = require("../middlewares/auth");
    const resp = await Solicitud.findAll({ where: { solicitado_por: firma(req), estado: ["aprobada", "rechazada"], visto: false }, limit: 20 });
    for (const x of resp) tareas.push({ tipo: "respuesta", urgencia: 1, texto: `Gerencia ${x.estado === "aprobada" ? "aprobó" : "rechazó"}: ${require("./solicitudesController").ACCIONES[x.accion]}${x.referencia ? ` · ${x.referencia}` : ""}`, detalle: x.respuesta || x.motivo, vista: x.orden_id && !x.venta_id ? "compras" : "ventas", id: x.orden_id && !x.venta_id ? x.orden_id : x.venta_id, boton: "Ver", solicitud_id: x.id, depto_libre: true });
  }
  // Ficha de licitación incompleta que cierra en menos de 24 horas
  if (comercial || gerente) {
    const pronto = await Licitacion.findAll({ where: { trabajo_etapa: { [Op.ne]: null }, estado_interno: { [Op.notIn]: ["postulada", "descartada"] },
      fecha_cierre: { [Op.between]: [new Date(), new Date(Date.now() + 24 * 3600e3)] } }, attributes: ["codigo", "nombre", "fecha_cierre", "documentos", "empresa_postula"] });
    for (const l of pronto) {
      const { faltaDoc, sumaPuntos } = require("../services/fichaLicitacion");
      const falta = (l.documentos || []).filter(faltaDoc);
      const puntos = falta.filter(sumaPuntos);
      if (!falta.length && l.empresa_postula) continue;
      const h = Math.max(1, Math.round((new Date(l.fecha_cierre) - Date.now()) / 3600e3));
      tareas.push({ tipo: "licitacion", urgencia: 0, depto: "comercial", texto: `La licitación «${l.nombre}» cierra en ${h} hora(s) y la ficha está incompleta`,
        detalle: `${l.codigo}${!l.empresa_postula ? " · falta elegir la empresa" : ""}${falta.length ? ` · faltan ${falta.length} documento(s): ${falta.slice(0, 3).map((d) => d.doc).join(", ")}${falta.length > 3 ? "…" : ""}` : ""}${puntos.length ? ` · ⭐ ${puntos.map((d) => d.doc).join(", ")} suma puntaje` : ""}`,
        vista: "licitaciones", id: l.codigo, boton: "Abrir ficha", cierre: l.fecha_cierre });
    }
  }
  // Encargos de gerencia: el área los ve como tarea; gerencia ve los que ya se hicieron
  {
    const Encargo = require("../models/Encargo");
    const VISTA = { cotizacion: "cotizaciones-buscar", licitacion: "licitaciones", venta: "ventas" };
    const ID = (e) => (e.tipo === "licitacion" ? e.ref_id : e.tipo === "cotizacion" ? ((e.referencia || "").match(/N° (\d+)/) || [])[1] || null : Number(e.ref_id) || null);
    const areas = [comercial && "comercial", operativo && "operativo"].filter(Boolean);
    if (areas.length && !gerente) {
      for (const e of await Encargo.findAll({ where: { estado: "pendiente", area: areas }, order: [["id", "ASC"]], limit: 30 }))
        tareas.push({ tipo: "encargo", encargo_id: e.id, encargo_area: e.area, urgencia: 0, texto: `📌 Gerencia pide: ${e.mensaje}`, detalle: `${e.referencia || ""}${e.referencia ? " · " : ""}${e.creado_por || ""} · ${new Date(e.createdAt).toLocaleDateString("es-CL", { timeZone: "America/Santiago" })}`, vista: VISTA[e.tipo] || null, id: ID(e), boton: "Ir" });
    }
    if (gerente || admin) {
      for (const e of await Encargo.findAll({ where: { estado: "hecho", visto: false }, order: [["hecho_en", "DESC"]], limit: 30 }))
        tareas.push({ tipo: "encargo_hecho", encargo_id: e.id, urgencia: 1, texto: e.aviso ? `📝 ${e.area === "operativo" ? "Operativo" : "Comercial"} modificó: ${e.respuesta}` : `✓ ${e.area === "operativo" ? "Operativo" : "Comercial"} respondió: ${e.respuesta || "hecho"}`, detalle: e.aviso ? `${e.referencia || ""} · ${e.hecho_por || ""} · aviso informativo` : `Le pediste: «${e.mensaje}»${e.referencia ? ` · ${e.referencia}` : ""} · ${e.hecho_por || ""}`, vista: "produccion", id: null, boton: "Ver en Producción" });
    }
  }
  // Llamar a clientes
  // Las llamadas por cotizaciones enviadas ya no van como tarea: las enviadas se revisan en su propio recuadro (Aceptada / Rechazada)
  // Departamento de cada tarea (cada pestaña muestra las suyas)
  const DEPTO = { avisar_cobro: "comercial", recordar_cobro: "comercial", moroso: "finanzas", iva: "finanzas", margen: "finanzas", oportunidad: "comercial", llamar: "comercial", facturar: "comercial", aceptar: "operativo", confirmar: "operativo", despachar: "operativo", entregar: "operativo", comprar: "operativo", recibir: "operativo", respaldo: "operativo", bandeja: "operativo", factoring: "finanzas", cobrar: "finanzas", pagar: "finanzas", correccion: "finanzas", alza: "finanzas", doc_venta: "operativo", revisar: "finanzas" };
  // "respuesta" va al departamento de quien pidió
  const AREA_ROL = { comercial: "comercial", operativo: "operativo", finanzas: "finanzas" };
  // Las solicitudes a gerencia se ven en el Inicio de cualquier área que esté mirando gerencia
  tareas.forEach((t) => { t.depto = t.tipo === "encargo" ? t.encargo_area : t.tipo === "encargo_hecho" ? "finanzas" : t.tipo === "respuesta" ? area || AREA_ROL[req.usuario?.rol] || "comercial" : t.tipo === "solicitud" ? area || "finanzas" : DEPTO[t.tipo] || "comercial"; });
  // Un solo aviso por venta y área: lo más urgente arriba y el resto en una línea chica (nunca tarjetas repetidas)
  {
    const nroV = (t) => Number((String(t.texto).match(/V-(\d+)/) || [])[1]) || 0;
    const grupos = new Map(); const sueltas = [];
    for (const t of tareas) {
      if (t.vista === "ventas" && t.id && !["solicitud", "respuesta", "encargo", "encargo_hecho"].includes(t.tipo)) {
        const k = `${t.depto}|${t.id}`;
        if (!grupos.has(k)) grupos.set(k, []);
        grupos.get(k).push(t);
      } else sueltas.push(t);
    }
    const unidas = [...grupos.values()].map((g) => {
      g.sort((a, b) => a.urgencia - b.urgencia);
      const [p, ...resto] = g;
      return { ...p, boton: "Gestionar", venta_num: nroV(p), extra: resto.map((r) => r.texto.replace(/^.*?V-\d+\s*[·:]?\s*/, "")) };
    });
    tareas.length = 0;
    tareas.push(...sueltas, ...unidas);
  }
  tareas.sort((a, b) => a.urgencia - b.urgencia || (a.venta_num || 0) - (b.venta_num || 0));

  // --- Total adjudicado (ventas registradas, con IVA) de la semana y del mes, por empresa ---
  const lunes = (() => { const d = new Date(`${hoyStr}T12:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); })();
  const ventasRecientes = await Venta.findAll({ where: { estado: { [Op.ne]: "anulada" }, fecha: { [Op.gte]: lunes < inicioMes ? lunes : inicioMes } }, attributes: ["fecha", "total", "empresa"], raw: true });
  const ventasMes = ventasRecientes.filter((v) => v.fecha >= inicioMes);
  const sumar = (lista) => {
    const r = { kenott: { total: 0, cantidad: 0 }, tactics: { total: 0, cantidad: 0 } };
    for (const v of lista) { const e = r[v.empresa] ? v.empresa : "kenott"; r[e].total += Number(v.total); r[e].cantidad += 1; }
    r.kenott.total = n(r.kenott.total); r.tactics.total = n(r.tactics.total);
    return { ...r, ambas: { total: r.kenott.total + r.tactics.total, cantidad: r.kenott.cantidad + r.tactics.cantidad } };
  };
  const adjudicado = { semana: sumar(ventasRecientes.filter((v) => v.fecha >= lunes)), mes: sumar(ventasMes), desde_semana: lunes };

  // Procesos de Mercado Público que cerraron en los últimos 7 días sin que se cotizaran (informativo, ya no se ejecutan)
  const [cerradasSinPostular] = await sequelize.query(`SELECT l.codigo, l.nombre, l.organismo, l.fecha_cierre, l.monto_estimado, l.fuente, l.estado_interno
    FROM licitaciones l
    WHERE l.fecha_cierre < NOW() AND l.fecha_cierre >= NOW() - INTERVAL '3 days' AND l.estado_interno NOT IN ('descartada', 'postulada')
      AND COALESCE(l.relevancia, 100) >= :rel
      AND NOT EXISTS (SELECT 1 FROM cotizaciones c WHERE UPPER(c.id_solicitud) = UPPER(l.codigo))
    ORDER BY l.fecha_cierre DESC LIMIT 30`, { replacements: { rel: Number(params.mp_relevancia_minima) || 0 } });

  // Cotizaciones enviadas sin respuesta: se revisan y se marcan Aceptada o Rechazada
  const enviadas = comercial ? await Cotizacion.findAll({ where: { estado: "cotizacion" }, order: [["fecha", "DESC"], ["id", "DESC"]], limit: 40,
    attributes: ["id", "numero", "empresa", "anterior", "cliente", "id_solicitud", "nombre_cotizacion", "fecha", "fecha_validez", "total", "creado_por"] }) : [];

  // Postuladas (confirmadas a mano): resumen del mes y seguimiento de las que esperan resultado
  let postuladas = null;
  if (comercial) {
    const [lista] = await sequelize.query(`SELECT l.codigo, l.nombre, l.organismo, l.fecha_cierre, l.fuente, l.postulada_en, l.postulada_por, l.postulada_empresa AS empresa,
        c.id AS cot_id, c.numero AS cot_numero, c.empresa AS cot_empresa, c.estado AS cot_estado, c.total AS cot_total, l.monto_estimado
      FROM licitaciones l LEFT JOIN cotizaciones c ON c.id = l.postulada_cotizacion_id
      WHERE l.estado_interno = 'postulada' ORDER BY l.postulada_en DESC NULLS LAST LIMIT 300`);
    const delMes = lista.filter((p) => p.postulada_en && ymd(new Date(p.postulada_en)) >= inicioMes);
    const res = (x) => (x.cot_estado === "aceptada" ? "ganada" : ["rechazada", "vencida"].includes(x.cot_estado) ? "perdida" : "esperando");
    const contar = (arr) => ({ cantidad: arr.length, monto: n(arr.reduce((s, x) => s + Number(x.cot_total || 0), 0)),
      kenott: arr.filter((x) => x.empresa !== "tactics").length, tactics: arr.filter((x) => x.empresa !== "kenott").length,
      ganadas: arr.filter((x) => res(x) === "ganada").length, perdidas: arr.filter((x) => res(x) === "perdida").length, esperando: arr.filter((x) => res(x) === "esperando").length });
    postuladas = {
      mes: contar(delMes),
      esperando: lista.filter((x) => res(x) === "esperando").slice(0, 30).map((x) => ({ codigo: x.codigo, nombre: x.nombre, organismo: x.organismo, cierre: x.fecha_cierre, fuente: x.fuente,
        postulada_en: x.postulada_en, por: x.postulada_por, empresa: x.empresa, cot_id: x.cot_id, cot_numero: x.cot_numero, cot_empresa: x.cot_empresa,
        total: x.cot_total != null ? n(x.cot_total) : (x.monto_estimado ? n(x.monto_estimado) : null), sin_cotizacion: !x.cot_id })),
      total_esperando: lista.filter((x) => res(x) === "esperando").length,
    };
  }

  const data = {
    tareas,
    postuladas,
    // Facturas por emitir (Inicio de Comercial, siempre arriba): todo lo que Operativo movió y falta facturar
    por_facturar: comercial ? porFacturar.map((v) => ({ id: v.id, numero: v.numero, cliente: v.cliente_nombre, oc: v.orden_compra_cliente, etapa: v.etapa,
      falta: n(Number(v.total) - Number(v.monto_facturado || 0)), parcial: v.estado_factura === "parcial" })) : [],
    enviadas: await (async () => {
      // Para cada una: ¿el proceso ya cerró (o la cotización venció)? Esas van primero: ya se puede ver el resultado
      const cods = [...new Set(enviadas.map((c) => String(c.id_solicitud || "").trim().toUpperCase()).filter(Boolean))];
      const lics = cods.length ? await Licitacion.findAll({ where: sequelize.where(sequelize.fn("UPPER", sequelize.col("codigo")), { [Op.in]: cods }), attributes: ["codigo", "fecha_cierre"] }) : [];
      const cierre = new Map(lics.map((l) => [String(l.codigo).toUpperCase(), l.fecha_cierre]));
      const hoyD = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
      return enviadas.map((c) => {
        const fc = cierre.get(String(c.id_solicitud || "").trim().toUpperCase()) || null;
        const cerro = fc ? new Date(fc) < new Date() : false;
        const vencio = c.fecha_validez && c.fecha_validez < hoyD;
        return { id: c.id, numero: c.numero, empresa: c.empresa, anterior: c.anterior, cliente: c.cliente, id_solicitud: c.id_solicitud, nombre: c.nombre_cotizacion, fecha: c.fecha, vence: c.fecha_validez, total: n(c.total), por: c.creado_por,
          cierre: fc, revisar: !!(cerro || vencio), motivo_revisar: cerro ? "el proceso ya cerró" : vencio ? "la cotización venció" : null };
      }).sort((x, y) => (y.revisar - x.revisar));
    })(),
    mp_cerradas: cerradasSinPostular.map((l) => ({ ...l, monto_estimado: l.monto_estimado ? n(l.monto_estimado) : null })),
    adjudicado,
    generado: new Date().toISOString(),
    mes_actual: {
      mes: mesActual.mes,
      ventas: mesActual.ventas,
      margen: mesActual.margen,
      margen_pct: mesActual.ventas ? Math.round((mesActual.margen / mesActual.ventas) * 100) : 0,
      gastos: mesActual.gastos,
      utilidad: mesActual.utilidad,
      cantidad: mesActual.cantidad,
      ticket_promedio: mesActual.cantidad ? n(mesActual.ventas / mesActual.cantidad) : 0,
      compras: mesActual.compras,
      estimadas: mesActual.estimadas || 0, // ventas aún comprando: van con el costo cotizado
    },
    serie,
    desvios_costo: desvios.sort((a, b) => Math.abs(b.diferencia) - Math.abs(a.diferencia)).slice(0, 10), // cotizado vs real
    top_productos: topProductos,
    catalogo: { ...catalogo, meses_antiguo: Number(params.meses_precio_antiguo) || 6 },
    licitaciones: {
      nuevas: licNuevas.length,
      ultima_revision: params.mp_ultima_sincronizacion || null,
      detalle: licNuevas.slice(0, 8).map((l) => ({ codigo: l.codigo, nombre: l.nombre, organismo: l.organismo, comuna: l.comuna, cierre: l.fecha_cierre, monto: l.monto_estimado ? n(l.monto_estimado) : null, productos: (l.items || []).length, fuente: l.fuente, prioridad: l.prioridad, relevancia: l.relevancia, ficha: fichaUrl(l) })),
    },
    por_seguir: { cantidad: porSeguir.length, detalle: porSeguir.slice(0, 10).map((c) => ({ id: c.id, numero: c.numero, empresa: c.empresa, anterior: c.anterior, id_solicitud: c.id_solicitud, cliente: c.cliente, nombre: c.nombre_cotizacion, fecha: c.fecha, vence: c.fecha_validez, ultimo_contacto: c.ultimo_contacto, proximo_contacto: c.proximo_contacto, neto: n(c.subtotal) })) },
    flujo: { por_aceptar: porAceptar.length, por_comprar: porComprar.length, por_confirmar: porConfirmar.length, por_facturar: porFacturar.length, por_despachar: porDespachar.length, por_entregar: porEntregar.length },
    por_comprar: { cantidad: porComprar.length, detalle: porComprar.slice(0, 10).map((v) => ({ id: v.id, numero: v.numero, cliente: v.cliente_nombre, fecha: v.fecha, neto: n(v.subtotal) })) },
    cuentas_por_cobrar: cxc,
    cuentas_por_pagar: cxp,
    iva: ivaResumen,
    caja,
    cotizaciones: cotizacionesKpi,
    ultimas_ventas: ventasPeriodo.slice(0, 5).map((v) => ({
      id: v.id, numero: v.numero, cliente: v.cliente_nombre, fecha: v.fecha, total: n(v.total), estado_pago: v.estado_pago,
    })),
  };

  // Rol "usuario": sin costos, márgenes, gastos, compras, caja ni cuentas por pagar
  if (!esAdmin(req)) {
    ["margen", "margen_pct", "gastos", "utilidad", "compras"].forEach((k) => delete data.mes_actual[k]);
    data.serie = data.serie.map(({ mes, ventas, cantidad }) => ({ mes, ventas, cantidad }));
    data.top_productos = data.top_productos.map(({ margen, ...resto }) => resto);
    delete data.cuentas_por_pagar;
    delete data.caja;
    delete data.por_comprar;
    data.limitado = true;
  }
  cacheInicio.guardar(claveCache, data);
  res.json({ ok: true, data });
});

// GET /api/dashboard/reportes?desde=2026-01-01&hasta=2026-12-31   (solo admin)
// Utilidad por cliente y por proveedor, ahorro frente a la opción 2 y diferencia cotizado vs. pagado.
const getReportes = handler(async (req, res) => {
  const hoy = new Date();
  const desde = req.query.desde || `${ymd(hoy).slice(0, 4)}-01-01`;
  const hasta = req.query.hasta || ymd(hoy);
  const ventas = await Venta.findAll({ where: { estado: "emitida", fecha: { [Op.between]: [desde, hasta] } } });
  const ventaIds = ventas.map((v) => v.id);
  const [gastos, ordenes, productos] = await Promise.all([
    Gasto.findAll({ where: { fecha: { [Op.between]: [desde, hasta] } } }),
    ventaIds.length ? OrdenCompra.findAll({ where: { venta_id: ventaIds, estado: "recibida" } }) : [],
    Producto.findAll({ attributes: ["id", "opcion2_proveedor", "opcion2_precio"] }),
  ]);
  const prod = new Map(productos.map((p) => [p.id, p]));

  // Gastos asociados a cada venta
  // Todo neto (sin IVA): el IVA de los gastos con factura es crédito, no costo
  const gastoVenta = new Map();
  let gastosGenerales = 0, ivaGastosVentas = 0, ivaGastosGenerales = 0;
  for (const g of gastos) {
    const neto = Number(g.monto) - Number(g.iva || 0);
    if (g.venta_id) { gastoVenta.set(g.venta_id, (gastoVenta.get(g.venta_id) || 0) + neto); ivaGastosVentas += Number(g.iva || 0); }
    else { gastosGenerales += neto; ivaGastosGenerales += Number(g.iva || 0); }
  }
  // Venta, materiales (compra real o estimada), gastos y utilidad de cada venta: la misma cuenta del Inicio y de la ficha
  const val = await require("../services/fichaFinanzas").valoresVentas(ventas);

  const porCliente = new Map();
  const porProveedor = new Map();
  for (const v of ventas) {
    const k = v.cliente_nombre || "Sin cliente";
    const c = porCliente.get(k) || { cliente: k, ventas: 0, neto: 0, margen: 0, gastos: 0 };
    c.ventas += 1;
    c.neto += Number(v.subtotal);
    c.margen += (val[v.id]?.vendido ?? Number(v.subtotal)) - (val[v.id]?.costo ?? Number(v.costo_total));
    c.gastos += gastoVenta.get(v.id) || 0;
    if (val[v.id]?.estimado) c.estimadas = (c.estimadas || 0) + 1;
    porCliente.set(k, c);
    for (const i of v.items) {
      const pk = i.proveedor || "SIN PROVEEDOR";
      const p = porProveedor.get(pk) || { proveedor: pk, compra: 0, venta: 0, margen: 0, ahorro_vs_opcion2: 0 };
      const compra = Number(i.costo) * Number(i.cantidad);
      p.compra += compra;
      p.venta += Number(i.precio) * Number(i.cantidad);
      p.margen += Number(i.precio) * Number(i.cantidad) - compra;
      const op2 = prod.get(i.producto_id);
      if (op2?.opcion2_precio && op2.opcion2_proveedor !== i.proveedor) p.ahorro_vs_opcion2 += (Number(op2.opcion2_precio) - Number(i.costo)) * Number(i.cantidad);
      porProveedor.set(pk, p);
    }
  }

  // Cotizado (costo copiado en la venta) vs. pagado real (orden de compra recibida)
  const diferencias = [];
  const ventaMap = new Map(ventas.map((v) => [v.id, v]));
  for (const oc of ordenes) {
    const v = ventaMap.get(oc.venta_id);
    for (const it of oc.items) {
      const vi = v?.items.find((x) => x.producto_id === it.producto_id);
      if (!vi) continue;
      const dif = Number(it.precio) - Number(vi.costo);
      if (Math.abs(dif) >= 1) {
        diferencias.push({ venta: v.numero, orden: oc.numero, proveedor: oc.proveedor_nombre, producto: it.nombre, cotizado: n(vi.costo), pagado: n(it.precio), diferencia: n(dif), cantidad: Number(it.cantidad) });
      }
    }
  }

  const redondearObj = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "number" && k !== "ventas" ? n(v) : v]));
  res.json({
    ok: true,
    data: {
      desde, hasta,
      totales: (() => {
        const vs = Object.values(val);
        const sum = (k) => vs.reduce((a, x) => a + (x[k] || 0), 0);
        const neto = sum("vendido");
        const total = ventas.reduce((s, v) => s + Number(v.total) - Number(v.nc_total || 0), 0);
        const ivaCompras = ordenes.reduce((s, o) => s + Number(o.iva || 0), 0);
        const materiales = sum("costo");
        const gv = [...gastoVenta.values()].reduce((s, x) => s + x, 0);
        return {
          ventas: ventas.length, neto: n(neto), total: n(total), iva_ventas: n(total - neto),
          // Materiales: lo comprado (recibido) + lo sacado de bodega; si la venta aún compra, + lo pedido y lo que falta (estimado)
          materiales: n(materiales), materiales_real: n(sum("comprado") + sum("inventario")), materiales_estimado: n(sum("pedido") + sum("falta")),
          compras_con_iva: n(ordenes.reduce((s, o) => s + Number(o.total || 0), 0)), iva_compras: n(ivaCompras),
          costo_cotizado: n(sum("costo_cotizado")), estimadas: vs.filter((x) => x.estimado).length,
          margen: n(neto - materiales),
          gastos_ventas: n(gv), iva_gastos_ventas: n(ivaGastosVentas),
          gastos_generales: n(gastosGenerales), iva_gastos_generales: n(ivaGastosGenerales),
          utilidad: n(neto - materiales - gv - gastosGenerales),
          iva_neto: n(total - neto - ivaCompras - ivaGastosVentas - ivaGastosGenerales),
        };
      })(),
      por_cliente: [...porCliente.values()].map((c) => redondearObj({ ...c, utilidad: c.margen - c.gastos })).sort((a, b) => b.neto - a.neto),
      por_proveedor: [...porProveedor.values()].map(redondearObj).sort((a, b) => b.compra - a.compra),
      diferencias: diferencias.sort((a, b) => Math.abs(b.diferencia * b.cantidad) - Math.abs(a.diferencia * a.cantidad)).slice(0, 100),
    },
  });
});

// GET /api/dashboard/periodo?desde=&hasta= — números del Inicio de Finanzas según el período elegido:
// margen de las ventas, caja (cobros − pagos), ventas sin órdenes y bodega (inventario de materiales)
const getPeriodo = async (req, res, next) => {
  try {
    const iso = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x || "") ? x : null);
    const hasta = iso(req.query.hasta) || new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
    const desde = iso(req.query.desde) || `${hasta.slice(0, 4)}-01-01`;
    const r = { desde, hasta };
    const [[v]] = await sequelize.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(subtotal), 0)::float AS ventas, COALESCE(SUM(costo_total), 0)::float AS costo
      FROM ventas WHERE estado <> 'anulada' AND fecha BETWEEN :desde AND :hasta`, { replacements: r });
    const [caja] = await sequelize.query("SELECT tipo, COALESCE(SUM(monto), 0)::float AS total FROM pagos WHERE fecha BETWEEN :desde AND :hasta GROUP BY tipo", { replacements: r });
    const [[sinOC]] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM ventas v WHERE v.estado <> 'anulada' AND v.etapa IN ('registrada', 'aceptada')
      AND NOT EXISTS (SELECT 1 FROM ordenes_compra o WHERE o.venta_id = v.id AND o.estado <> 'anulada')`);
    const { movimientos, existencias } = require("../services/inventario");
    const ex = await existencias(); const mov = await movimientos();
    let entro = 0, salio = 0, sobrantes = 0;
    for (const m of mov) {
      const f = String(m.fecha || "").slice(0, 10);
      if (f < desde || f > hasta) continue;
      const val = m.cantidad * m.costo_unit;
      if (m.tipo === "entrada") { entro += val; if (/sobra|sobrante|extra/i.test(`${m.origen || ""} ${m.detalle || ""}`)) sobrantes += val; } else if (m.tipo === "salida") salio += val;
    }
    const enBodega = [...ex.values()].filter((x) => x.stock > 0);
    const quietos = enBodega.filter((x) => x.dias >= 90);
    const cobros = caja.find((x) => x.tipo === "cobro")?.total || 0, pagos = caja.find((x) => x.tipo === "pago")?.total || 0;
    res.json({ ok: true, data: { ...r,
      margen: { ventas: Math.round(v.ventas), margen: Math.round(v.ventas - v.costo), pct: v.ventas ? Math.round(((v.ventas - v.costo) / v.ventas) * 1000) / 10 : 0, n: v.n },
      caja: { cobros: Math.round(cobros), pagos: Math.round(pagos), neto: Math.round(cobros - pagos) },
      sin_ordenes: sinOC.n,
      bodega: { productos: enBodega.length, monto: enBodega.reduce((a, x) => a + x.valor, 0), entro: Math.round(entro), salio: Math.round(salio), sobrantes: Math.round(sobrantes),
        quietos: quietos.length, monto_quieto: quietos.reduce((a, x) => a + x.valor, 0) } } });
  } catch (e) { next(e); }
};

// GET /api/dashboard/compras-mes?mes=YYYY-MM — las compras recibidas del mes (las del gráfico), con la venta a la que pertenecen
const getComprasMes = handler(async (req, res) => {
  const mes = /^\d{4}-\d{2}$/.test(req.query.mes || "") ? req.query.mes : new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" }).slice(0, 7);
  const [filas] = await sequelize.query(`SELECT o.id, o.numero, o.proveedor_nombre AS proveedor, o.documento, to_char(o.fecha_recepcion, 'YYYY-MM-DD') AS fecha, o.subtotal::float AS neto, o.total::float AS total,
      o.empresa, o.destino, o.venta_id, v.numero AS venta, v.cliente_nombre AS cliente, v.estado AS venta_estado
    FROM ordenes_compra o LEFT JOIN ventas v ON v.id = o.venta_id
    WHERE o.estado = 'recibida' AND to_char(o.fecha_recepcion, 'YYYY-MM') = :mes
    ORDER BY o.fecha_recepcion DESC, o.id DESC`, { replacements: { mes } });
  res.json({ ok: true, data: { mes, compras: filas, neto: filas.reduce((a, f) => a + f.neto, 0) } });
});

module.exports = { getDashboard, getReportes, getPeriodo, getComprasMes };
