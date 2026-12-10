const crypto = require("crypto");
const { Op } = require("sequelize");
const { firma, esGerencia } = require("../middlewares/auth");
const sequelize = require("../../config/database");
const OrdenCompra = require("../models/OrdenCompra");
const Proveedor = require("../models/Proveedor");
const Producto = require("../models/Producto");
const Venta = require("../models/Venta");
const Gasto = require("../models/Gasto");
const PrecioProveedor = require("../models/PrecioProveedor");
const DocumentoCompra = require("../models/DocumentoCompra");
const { handler, ErrorNegocio } = require("../services/erp");
const { empresaCompradora } = require("../services/empresas");
const { getParametros } = require("../services/parametros");
const { recalcular, origenDe, normProv, registrar } = require("../services/precios");
const { unidadDeProducto } = require("../services/unidades");
const ia = require("../services/ia");
const { pendientesPorProducto, repartoInicial, dividir } = require("../services/repartoCompra");
const regFactura = require("../services/registroFactura");

// "Subir factura de compra" (Operativo): Claude lee la factura del proveedor, se compara con nuestra compra
// (C-0001...) o se crea una compra nueva, y los precios entran al catálogo con la fecha de la factura.
const ALZA = 0.10; // más de 10% sobre el precio del catálogo: aviso a gerencia
const hoyISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
const sumarDias = (f, n) => { const d = new Date(`${String(f).slice(0, 10)}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + (Number(n) || 0)); return d.toISOString().slice(0, 10); };
const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString("es-CL")}`;
const numeroCompra = (id) => `C-${String(id).padStart(4, "0")}`;

// Archivos leídos esperando que se registre la factura (8 horas: se puede recuperar el trabajo si se cerró la ventana)
const pendientes = new Map();
const guardarPendiente = (file) => {
  const ahora = Date.now();
  for (const [k, x] of pendientes) if (ahora - x.t > 8 * 3600e3) pendientes.delete(k);
  const token = crypto.randomUUID();
  pendientes.set(token, { buf: file.buffer, nombre: file.originalname, mime: file.mimetype || "application/pdf", t: ahora });
  return token;
};

// Precio de una factura al catálogo: historial con la fecha de la factura, reglas de siempre y aviso de alza (> 10%)
// Ficha del proveedor: el mismo nombre, el mismo RUT o el mismo nombre sin espacios/SPA/LTDA
// ("MERCADO LIBRE" = "MERCADOLIBRE SPA"); solo si no hay ninguno se crea uno nuevo
const claveProv = (x) => String(x || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\b(SPA|LTDA|LIMITADA|S\.?A\.?|E\.?I\.?R\.?L\.?|Y CIA|CIA)\b/g, "").replace(/[^A-Z0-9]/g, "");
async function fichaProveedorFactura(nombre, extra, t) {
  let f = await Proveedor.findOne({ where: sequelize.where(sequelize.fn("upper", sequelize.col("nombre")), nombre), transaction: t });
  if (!f && extra.rut) f = await Proveedor.findOne({ where: { rut: extra.rut }, transaction: t });
  if (!f && claveProv(nombre).length >= 3) f = (await Proveedor.findAll({ attributes: ["id", "nombre"], transaction: t })).find((x) => claveProv(x.nombre) === claveProv(nombre)) || null;
  if (f && !f.tipo) f = await Proveedor.findByPk(f.id, { transaction: t });
  return f || Proveedor.create({ nombre, ...extra, tipo: "proveedor" }, { transaction: t });
}

async function precioDesdeFactura(p, { proveedor, precio, fecha, documento, cantidad, unidad, descripcion, marca, calce, origen, usuario, motivo, confirmado }, t) {
  const antes = Number(p.precio_compra) || 0;
  // Nombre de relleno (OTROS, COTIZAR…): no es un proveedor, su precio no va al catálogo
  if (require("../services/precios").esGenerico(proveedor)) return { antes, despues: antes, alza: null };
  // Freno: precio mucho menor (menos de 40%) o mucho mayor (más de 2,5 veces) que el actual. Ej.: precio por metro guardado en un rollo de 25 m.
  // Sin confirmación no se aplica (queda el aviso en REVISAR); confirmado, se aplica y queda anotado quién y por qué.
  const raro = antes > 0 && (precio < antes * 0.4 || precio > antes * 2.5);
  if (raro && !confirmado) {
    await registrar({ usuario, tabla: "productos", registro_id: p.id, campo: "precio_dudoso", antes: String(antes), despues: String(Math.round(precio)), motivo: `Precio dudoso (no aplicado) en ${documento || "factura"} de ${proveedor}` }, t);
    const aviso = `⚠ PRECIO DUDOSO ${pesos(precio)} en ${documento || "factura"} ${proveedor} (actual ${pesos(antes)}): no se aplicó`;
    await p.update({ revisar: [aviso, p.revisar].filter(Boolean).join(" | ").slice(0, 1000) }, { transaction: t });
    return { antes, despues: antes, alza: null, dudoso: { codigo: p.codigo, nombre: p.nombre, antes, precio: Math.round(precio), proveedor } };
  }
  if (raro) await registrar({ usuario, tabla: "productos", registro_id: p.id, campo: "precio_confirmado", antes: String(antes), despues: String(Math.round(precio)), motivo: `Cambio grande confirmado: ${String(confirmado).slice(0, 200)}` }, t);
  await PrecioProveedor.create({
    producto_id: p.id, proveedor, precio: Math.round(precio), fecha: fecha || hoyISO(), documento, cantidad: cantidad || null, unidad: unidad || null,
    descripcion_proveedor: descripcion || null, marca: marca || null, calce: calce && calce !== "sin_producto" ? calce : null, origen, creado_por: usuario,
  }, { transaction: t });
  await recalcular(p, { t, usuario, motivo });
  await preciosDeFormatos(p, { proveedor, precio, fecha, documento, origen, usuario }, t);
  let alza = null;
  if (antes > 0 && precio > antes * (1 + ALZA)) {
    const pct = Math.round((precio / antes - 1) * 100);
    alza = { producto_id: p.id, codigo: p.codigo, nombre: p.nombre, antes, ahora: Math.round(precio), pct, proveedor };
    const aviso = `ALZA ${pct}% ${proveedor} ${documento || ""} (${pesos(precio)} vs ${pesos(antes)})`.replace(/\s+/g, " ");
    await p.update({ revisar: [aviso, p.revisar].filter(Boolean).join(" | ").slice(0, 1000) }, { transaction: t });
    await registrar({ usuario, tabla: "productos", registro_id: p.id, campo: "alza", antes: String(antes), despues: String(Math.round(precio)), motivo: `Alza ${pct}% en ${documento || "factura"} de ${proveedor}` }, t);
  }
  // Toda carga de precio desde factura queda para revisión de gerencia: baja fuerte (posible error de unidad) o primer precio
  if (!alza && antes > 0 && precio < antes * 0.7) {
    const pct = Math.round((1 - precio / antes) * 100);
    await registrar({ usuario, tabla: "productos", registro_id: p.id, campo: "baja", antes: String(antes), despues: String(Math.round(precio)), motivo: `Baja ${pct}% en ${documento || "factura"} de ${proveedor}` }, t);
  } else if (!alza && !(antes > 0)) {
    await registrar({ usuario, tabla: "productos", registro_id: p.id, campo: "precio_nuevo", antes: "0", despues: String(Math.round(precio)), motivo: `Primer precio en ${documento || "factura"} de ${proveedor}` }, t);
  }
  return { antes, despues: Number(p.precio_compra) || 0, alza };
}

// Mismo producto en otros formatos (por metro / rollo 25 m / rollo 100 m, enlazados con "formato_de" en el catálogo):
// su precio se calcula con la misma factura según la medida de cada uno (precio por metro × metros del formato)
async function preciosDeFormatos(p, { proveedor, precio, fecha, documento, origen, usuario }, t) {
  const { medidaDe } = require("../services/medida");
  const base = p.formato_de || p.id;
  const grupo = await Producto.findAll({ where: { activo: true, [Op.or]: [{ id: base }, { formato_de: base }], id: { [Op.ne]: p.id } }, transaction: t });
  if (!grupo.length) return;
  const mp = medidaDe(p.nombre);
  if (!mp) return;
  for (const q of grupo) {
    const mq = medidaDe(q.nombre);
    if (!mq || mq.u !== mp.u) continue;
    const pq = Math.round((precio / mp.n) * mq.n);
    await PrecioProveedor.create({ producto_id: q.id, proveedor, precio: pq, fecha: fecha || hoyISO(), documento, descripcion_proveedor: `Calculado desde N° ${p.codigo} (${mp.n} ${mp.u} a ${pesos(precio)})`, origen, creado_por: usuario }, { transaction: t });
    await recalcular(q, { t, usuario, motivo: `Formato de N° ${p.codigo}: ${documento || "factura"} ${proveedor}` });
  }
}

// POST /api/ordenes-compra/factura/archivo   { token } → ¿sigue guardado?  |  archivo o { bandeja_id } → nuevo token (sin volver a leer)
// Para recuperar una factura que se estaba revisando cuando se cerró la ventana
const archivoPendiente = handler(async (req, res) => {
  const token = String(req.body?.token || "");
  if (token && !req.file && !Number(req.body?.bandeja_id)) return res.json({ ok: true, data: { vivo: pendientes.has(token) } });
  let file = req.file;
  if (!file && Number(req.body?.bandeja_id)) {
    const bd = await require("../models/DocumentoBandeja").findByPk(Number(req.body.bandeja_id));
    if (!bd) throw new ErrorNegocio("Documento de la bandeja no encontrado", 404);
    file = { buffer: bd.datos, originalname: bd.nombre_archivo, mimetype: bd.mime };
  }
  if (!file) throw new ErrorNegocio("Adjunta el archivo de la factura");
  res.json({ ok: true, data: { archivo_token: guardarPendiente(file), archivo: file.originalname } });
});

// POST /api/ordenes-compra/factura/leer   (multipart: archivo, orden_id opcional)
const leer = handler(async (req, res) => {
  // Desde la bandeja de documentos: el archivo ya está guardado y leído
  let file = req.file; let extraido = null; let bandeja = null;
  if (!file && Number(req.body?.bandeja_id)) {
    bandeja = await require("../models/DocumentoBandeja").findByPk(Number(req.body.bandeja_id));
    if (!bandeja) throw new ErrorNegocio("Documento de la bandeja no encontrado", 404);
    file = { buffer: bandeja.datos, originalname: bandeja.nombre_archivo, mimetype: bandeja.mime };
    extraido = bandeja.lectura || null;
    if (!req.body.venta_id && bandeja.venta_id && !req.body.orden_id) req.body.venta_id = bandeja.venta_id;
  }
  if (!file) throw new ErrorNegocio("Adjunta la factura (PDF, foto o XML)");
  req.file = file;
  const { indiceCatalogo } = require("./iaController");
  const { indice, productos } = await indiceCatalogo();
  const r = await ia.leerDocumentoProveedor(file, indice, firma(req), extraido);
  const ordenId = Number(req.body?.orden_id) || null;
  const orden = ordenId ? await OrdenCompra.findByPk(ordenId) : null;
  if (ordenId && !orden) throw new ErrorNegocio("Compra no encontrada", 404);
  // Subida desde el cuadro de compra de una venta: cada producto se calza con las líneas de la venta
  const ventaId = Number(req.body?.venta_id) || null;
  const venta = ventaId ? await Venta.findByPk(ventaId, { attributes: ["id", "numero", "items", "empresa", "cliente_nombre"] }) : null;
  const usadosVenta = new Set();

  const ver = (p) => (p ? { id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, precio_compra: Number(p.precio_compra) || 0, proveedor: p.proveedor } : null);
  const usados = new Set();
  // Lo aprendido de este proveedor (código o descripción → producto nuestro + factor de la presentación)
  const { equivalenciasDe, factorDeDescripcion } = require("../services/presentaciones");
  const eqs = await equivalenciasDe(r.encabezado.proveedor || orden?.proveedor_nombre);
  const lineas = r.lineas.map((l, i) => {
    const eq = eqs.buscar(l);
    const prod = eq && productos.get(eq.producto_id) ? productos.get(eq.producto_id) : l.producto_id ? productos.get(l.producto_id) : null;
    const factor = eq ? Number(eq.factor) || 1 : 1;
    let pedido = null;
    if (orden) {
      const k = orden.items.findIndex((it, j) => !usados.has(j) && prod && it.producto_id === prod.id);
      if (k >= 0) { usados.add(k); pedido = { cantidad: Number(orden.items[k].cantidad), precio: Number(orden.items[k].precio), indice: k }; }
    }
    const precio = Number(l.precio_neto) || 0;
    const cantBase = Number(l.cantidad) * factor; const precioBase = precio / factor;
    const antes = Number(prod?.precio_compra) || 0;
    let venta_indice = null;
    if (venta && prod) {
      const k = venta.items.findIndex((it, j) => !usadosVenta.has(j) && it.producto_id === prod.id);
      if (k >= 0) { usadosVenta.add(k); venta_indice = k; }
    }
    return {
      venta_indice, venta_linea: venta_indice != null ? { nombre: venta.items[venta_indice].nombre, cantidad: Number(venta.items[venta_indice].cantidad) } : null,
      i, descripcion: l.descripcion, codigo_proveedor: l.codigo_proveedor, marca: l.marca, unidad: l.unidad, cantidad: l.cantidad,
      precio_neto: precio, total_linea: l.total_linea, calce: eq ? "exacto" : l.calce, nota: eq ? `Aprendido: ${eq.codigo_proveedor ? `código ${eq.codigo_proveedor}` : "misma descripción"} → × ${factor}` : l.nota,
      factor, aprendido: !!eq, factor_sugerido: factorDeDescripcion(l.descripcion),
      producto: ver(prod), candidatos: (l.candidatos || []).slice(0, 6).map(ver),
      pedido,
      diferencia: orden ? (!pedido ? "No estaba en la compra" : [
        Math.abs(pedido.precio - precioBase) > Math.max(1, pedido.precio * 0.01) ? `precio ${pesos(pedido.precio)} → ${pesos(Math.round(precioBase))}` : null,
        Number(pedido.cantidad) !== cantBase ? `cantidad ${pedido.cantidad} → ${cantBase}` : null,
      ].filter(Boolean).join(" · ") || null) : null,
      alza: antes > 0 && precioBase > antes * (1 + ALZA) ? Math.round((precioBase / antes - 1) * 100) : null,
    };
  });
  // Qué ventas necesitan cada producto (primero la venta desde la que se sube, después las más antiguas) y reparto propuesto
  const pend = await pendientesPorProducto(lineas.map((l) => l.producto?.id), ventaId, { excluirOrdenId: orden?.id || null });
  for (const l of lineas) {
    l.ventas_pendientes = l.producto ? pend.get(l.producto.id) || [] : [];
    l.reparto = repartoInicial(l.cantidad, l.ventas_pendientes, ventaId || orden?.venta_id || null);
    // La venta desde donde se sube aparece con su número aunque no necesite el producto (compra extra)
    for (const r of l.reparto) if (r.venta_id && !l.ventas_pendientes.some((c) => c.venta_id === r.venta_id)) {
      const v = r.venta_id === venta?.id ? venta : await Venta.findByPk(r.venta_id, { attributes: ["id", "numero", "cliente_nombre"] });
      l.ventas_pendientes = [...l.ventas_pendientes, { venta_id: r.venta_id, numero: v?.numero || `venta ${r.venta_id}`, cliente: v?.cliente_nombre || null, falta: 0 }];
    }
  }
  const faltan = orden ? orden.items.filter((_, j) => !usados.has(j)).map((it) => ({ nombre: it.nombre, cantidad: Number(it.cantidad), precio: Number(it.precio) })) : [];

  // Proveedor y compras pendientes del mismo proveedor (para asociar la factura)
  const e = r.encabezado;
  const prov = await require("../services/proveedorDoc").proveedorDeDocumento(e);
  // Proveedor con otro nombre parecido ya registrado (MYB / COMERCIAL M Y B): se avisa para usar el mismo
  const normP = (x) => String(x || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\b(COMERCIAL(IZADORA)?|SOCIEDAD|SPA|LTDA|LIMITADA|S\.?A\.?|E\.?I\.?R\.?L\.?|Y CIA|CIA|IMPORTADORA|DISTRIBUIDORA)\b/g, "").replace(/[^A-Z0-9]/g, "");
  const nombreDoc = prov?.nombre || e.proveedor;
  const proveedores_parecidos = nombreDoc && normP(nombreDoc).length >= 3
    ? (await Proveedor.findAll({ attributes: ["id", "nombre"] })).filter((x) => x.nombre !== nombreDoc && normP(x.nombre) === normP(nombreDoc)).map((x) => x.nombre).slice(0, 3) : [];

  const donde = venta
    ? { estado: "borrador", [Op.or]: [{ venta_id: venta.id }, ...(prov ? [{ proveedor_id: prov.id }] : [])] }
    : prov ? { proveedor_id: prov.id, estado: "borrador" } : null;
  // ¿Ya está registrada? (mismo proveedor y mismo N° de documento)
  const folioDoc = String(e.numero_documento || "").trim();
  const yaRegistrada = prov && folioDoc ? await OrdenCompra.findAll({ where: { proveedor_id: prov.id, estado: { [Op.ne]: "anulada" },
    documento: { [Op.in]: [folioDoc, `BOL ${folioDoc}`] } }, attributes: ["id", "numero", "fecha_factura", "venta_id", "total"], raw: true }) : [];
  // Venta de cada compra ya registrada con este documento, para decir dónde quedó
  if (yaRegistrada.length) {
    const vs = await Venta.findAll({ where: { id: yaRegistrada.map((o) => o.venta_id).filter(Boolean) }, attributes: ["id", "numero", "cliente_nombre"], raw: true });
    for (const o of yaRegistrada) { const v = vs.find((x) => x.id === o.venta_id); o.venta = v ? `${v.numero}${v.cliente_nombre ? ` · ${v.cliente_nombre}` : ""}` : "sin venta"; }
  }
  const sugeridas = !orden && donde ? await OrdenCompra.findAll({ where: donde, attributes: ["id", "numero", "fecha", "total", "venta_id", "proveedor_nombre"], order: [["id", "DESC"]], limit: 15, raw: true }) : [];
  const neto = lineas.reduce((s, l) => s + Math.round(l.precio_neto * l.cantidad), 0);
  // Mismo proveedor y mismo monto pero otro N° (ej. la factura subida de nuevo con el N° de la guía): se avisa antes de registrar
  const totalDoc = Number(r.control?.total_documento) || neto + Math.round(neto * 0.19);
  const mismoMonto = prov && totalDoc > 0 ? (await OrdenCompra.findAll({ where: { proveedor_id: prov.id, estado: "recibida", total: { [Op.between]: [totalDoc - 2, totalDoc + 2] },
    ...(orden ? { id: { [Op.ne]: orden.id } } : {}) }, attributes: ["id", "numero", "documento", "fecha_factura", "venta_id", "total"], order: [["id", "DESC"]], limit: 5, raw: true }))
    .filter((o) => !yaRegistrada.some((y) => y.id === o.id)) : [];
  // También gastos por el mismo monto (ej. la boleta ya se registró como gasto)
  if (totalDoc > 0) {
    const gs = await Gasto.findAll({ where: { monto: { [Op.between]: [totalDoc - 2, totalDoc + 2] }, fecha: { [Op.gte]: new Date(Date.now() - 120 * 86400e3).toISOString().slice(0, 10) } }, attributes: ["id", "descripcion", "comprobante", "total_x"].slice(0, 3), limit: 3, raw: true });
    for (const g of gs) mismoMonto.push({ id: `g${g.id}`, numero: "Gasto", documento: g.comprobante || "—", venta: g.descripcion || "gasto", total: totalDoc });
  }
  if (mismoMonto.some((o) => o.venta_id)) {
    const vs = await Venta.findAll({ where: { id: mismoMonto.map((o) => o.venta_id).filter(Boolean) }, attributes: ["id", "numero"], raw: true });
    for (const o of mismoMonto) if (o.numero !== "Gasto") o.venta = vs.find((x) => x.id === o.venta_id)?.numero || "sin venta";
  }
  // Venta de esta compra (la de la venta desde donde se sube, o la de la orden) para mostrarla arriba
  const ventaTitulo = venta || (orden?.venta_id ? await Venta.findByPk(orden.venta_id, { attributes: ["id", "numero", "empresa", "cliente_nombre", "items"] }) : null);
  // Otras compras de esa venta: para avisar si una línea de la venta ya está pedida en otra compra
  const otrasCompras = ventaTitulo ? await OrdenCompra.findAll({ where: { venta_id: ventaTitulo.id, estado: { [Op.ne]: "anulada" }, ...(orden ? { id: { [Op.ne]: orden.id } } : {}) }, attributes: ["id", "numero", "estado", "items", "proveedor_nombre"] }) : [];
  // La factura entra a su orden: si este proveedor ya tiene en esta venta una orden pedida (borrador) o una recibida sin factura
  const ordenSugerida = !orden && ventaTitulo && prov ? await OrdenCompra.findOne({ where: { venta_id: ventaTitulo.id, proveedor_id: prov.id,
    [Op.or]: [{ estado: "borrador" }, { estado: "recibida", documento: null }] }, attributes: ["id", "numero", "estado", "total"], order: [["id", "DESC"]], raw: true }) : null;
  // Compras abiertas de esta venta y de este proveedor (para elegir en "Es para:" línea por línea)
  const condAbiertas = [...(ventaTitulo ? [{ venta_id: ventaTitulo.id }] : []), ...(prov ? [{ proveedor_id: prov.id }] : [])];
  const abiertas = condAbiertas.length ? await OrdenCompra.findAll({ where: { estado: { [Op.notIn]: ["anulada", "recibida"] }, [Op.or]: condAbiertas, ...(orden ? { id: { [Op.ne]: orden.id } } : {}) },
    attributes: ["id", "numero", "estado", "venta_id", "proveedor_id", "proveedor_nombre", "items"], order: [["id", "DESC"]], limit: 25 }) : [];
  const ventasAb = abiertas.length ? await Venta.findAll({ where: { id: [...new Set(abiertas.map((o) => o.venta_id).filter(Boolean))] }, attributes: ["id", "numero", "cliente_nombre"], raw: true }) : [];
  const compras_abiertas = abiertas.filter((o) => (o.items || []).length).map((o) => {
    const v = ventasAb.find((x) => x.id === o.venta_id);
    return { id: o.id, numero: o.numero, estado: o.estado, proveedor: o.proveedor_nombre, es_proveedor: !!prov && o.proveedor_id === prov.id, venta_id: o.venta_id, venta: v ? `${v.numero} · ${v.cliente_nombre || ""}`.trim() : "sin venta",
      items: (o.items || []).map((it, k) => ({ k, producto_id: it.producto_id, nombre: it.nombre, unidad: it.unidad, cantidad: Number(it.cantidad) })) };
  });
  // Lo que ya llegó de cada línea de la venta (compras recibidas, repartido de arriba hacia abajo): la factura completa el resto
  const estVenta = ventaTitulo ? require("../services/cuadroCompra").estadoLineas(ventaTitulo.items || [], otrasCompras.filter((o) => o.estado === "recibida")) : [];
  const enCompra = (pid) => otrasCompras.filter((o) => (o.items || []).some((it) => Number(it.producto_id) === Number(pid))).map((o) => ({ numero: o.numero, recibida: o.estado === "recibida", estado: o.estado, proveedor: o.proveedor_nombre,
    queda_vacia: o.estado !== "recibida" && (o.items || []).every((it) => Number(it.producto_id) === Number(pid)) }));
  res.json({
    ok: true,
    data: {
      archivo_token: guardarPendiente(req.file), archivo: req.file.originalname, bandeja_id: bandeja?.id || null,
      encabezado: { ...e, proveedor: prov?.nombre || e.proveedor,
        // A nombre de quién viene el documento: su IVA va a esa empresa
        empresa_documento: empresaCompradora(e.cliente_rut, e.cliente_razon_social, await getParametros()) },
      proveedor_existente: prov ? { id: prov.id, nombre: prov.nombre } : null,
      control: r.control, truncado: r.truncado, lineas, faltan, sugeridas, ya_registrada: yaRegistrada, mismo_monto: mismoMonto, compras_abiertas, proveedores_parecidos, orden_sugerida: ordenSugerida,
      totales: { neto, iva: Math.round(neto * 0.19), total: neto + Math.round(neto * 0.19) },
      orden: orden ? { id: orden.id, numero: orden.numero, total: Number(orden.total), estado: orden.estado, documento: orden.documento } : null,
      venta: ventaTitulo ? { id: ventaTitulo.id, numero: ventaTitulo.numero, empresa: ventaTitulo.empresa, cliente: ventaTitulo.cliente_nombre || "" } : null,
      // Para asociar a mano una línea de la factura con una línea del pedido o de la venta ("Es para:")
      orden_items: orden ? orden.items.map((it, k) => ({ k, producto_id: it.producto_id, nombre: it.descripcion_cliente || it.nombre, unidad: it.unidad, cantidad: Number(it.cantidad) })) : [],
      venta_items: ventaTitulo ? (ventaTitulo.items || []).map((it, k) => ({ k, producto_id: it.producto_id, nombre: it.descripcion_cliente || it.nombre, unidad: it.unidad, cantidad: Number(it.cantidad),
        complemento: !!it.complemento_de, en_compra: it.producto_id ? enCompra(it.producto_id) : [], recibido: Number(estVenta[k]?.recibido) || 0, stock: require("../services/cuadroCompra").stockDe(it) || 0 })).filter((x) => !x.complemento) : [],
      // Líneas de la venta de esta compra, para marcar un producto como "complemento de" una de ellas
      complementos: ventaTitulo ? (ventaTitulo.items || []).map((it, k) => ({ k, nombre: it.descripcion_cliente || it.nombre, complemento: !!it.complemento_de })).filter((x) => !x.complemento) : [],
    },
  });
});

const TIPOS_GASTO = ["flete", "combustible", "comision", "general", "herramienta", "mano_obra", "financiero"];

// POST /api/ordenes-compra/factura/registrar
// { archivo_token, orden_id | null, venta_id, gasto_id, proveedor, documento, fecha, empresa, neto, iva, total,
//   lineas: [{ producto_id | nuevo: { nombre, unidad, categoria }, descripcion, cantidad, precio, unidad, marca, calce }] }
const registrarFactura = handler(async (req, res) => {
  const b = req.body || {};
  const proveedor = normProv(b.proveedor);
  if (!proveedor) throw new ErrorNegocio("Indica el proveedor");
  const boleta = b.tipo_documento === "boleta";
  const folio = String(b.documento || "").trim() || (boleta ? "S/N" : "");
  if (!folio) throw new ErrorNegocio("Indica el N° de factura");
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha || "") ? b.fecha : hoyISO();
  // Líneas que son gasto (herramienta, flete, consumo…): no van al catálogo; quedan como gasto con su parte del IVA (crédito)
  const gastoLineas = (b.lineas || []).filter((l) => l.destino?.tipo === "gasto" && Number(l.precio) > 0 && Number(l.cantidad) > 0);
  const lineas = (b.lineas || []).filter((l) => l.destino?.tipo !== "gasto" && (l.producto_id || l.nuevo?.nombre) && Number(l.precio) > 0 && Number(l.cantidad) > 0);
  if (!lineas.length && !gastoLineas.length) throw new ErrorNegocio("No hay líneas con producto, cantidad y precio");
  const ordenesPorVenta = b.ordenes_por_venta && typeof b.ordenes_por_venta === "object" ? b.ordenes_por_venta : {};
  if (b.gasto_id && !esGerencia(req)) throw new ErrorNegocio("Solo gerencia puede pasar un gasto a compra", 403);
  const usuario = firma(req);
  const doc = `${boleta ? "BOL." : "FACT."} ${folio}`;

  const out = await sequelize.transaction(async (t) => {
    regFactura.iniciar(t); // anota lo que se crea y cambia, para poder deshacer el registro
    const fotoRegistro = () => regFactura.guardar(t, { folio: doc.replace(/^(FACT|BOL)\.\s*/, ""), proveedor: ficha?.nombre || proveedor, total: Number(b.total) || null, bandeja_id: b.bandeja_id, usuario });
    // Proveedor
    const ficha = await fichaProveedorFactura(proveedor, { razon_social: b.razon_social || null, rut: b.rut || null }, t);
    const origen = await origenDe(ficha.nombre, t);
    const resumen = { precios: 0, productos_nuevos: 0, cambios_precio: [], alzas: [] };

    // Productos (los nuevos quedan POR CLASIFICAR)
    let siguiente = (Number(await Producto.max("codigo", { transaction: t })) || 0) + 1;
    const items = [];
    for (const l of lineas) {
      let p;
      if (l.producto_id) {
        p = await Producto.findByPk(l.producto_id, { transaction: t, lock: t.LOCK.UPDATE });
        if (!p) throw new ErrorNegocio(`Producto ${l.producto_id} no existe`, 404);
        // Gerencia puede corregir la descripción del producto del catálogo desde la factura
        const nuevoNombre = l.renombrar ? require("../services/textos").limpiarTexto(String(l.renombrar)).trim().toUpperCase() : "";
        if (nuevoNombre && nuevoNombre !== p.nombre) {
          if (!esGerencia(req)) throw new ErrorNegocio("Solo gerencia cambia la descripción de un producto del catálogo");
          await registrar({ usuario, tabla: "productos", registro_id: p.id, campo: "nombre", antes: p.nombre, despues: nuevoNombre, motivo: `Desde ${doc} ${proveedor}` }, t);
          await p.update({ nombre: nuevoNombre }, { transaction: t });
          resumen.renombrados = (resumen.renombrados || 0) + 1;
        }
      } else {
        p = await Producto.create({
          codigo: siguiente++, nombre: String(l.nuevo.nombre).trim().toUpperCase(),
          categoria: esGerencia(req) && l.nuevo.categoria ? String(l.nuevo.categoria).toUpperCase() : "POR CLASIFICAR",
          unidad: unidadDeProducto(l.nuevo.nombre, l.nuevo.unidad || l.unidad), revisar: `Agregado desde ${doc} ${proveedor} por ${usuario}`.slice(0, 250),
        }, { transaction: t });
        await registrar({ usuario, tabla: "productos", registro_id: p.id, campo: "creado", despues: p.nombre, motivo: `Desde ${doc} ${proveedor}` }, t);
        resumen.productos_nuevos++;
      }
      items.push({ p, l });
      // Presentación (bidón 5 L, rollo 50 m…): se recuerda proveedor + código/descripción → producto + factor
      if (l.aprender && Number(l.aprender.factor) > 0) {
        await require("../services/presentaciones").aprender({ proveedor: ficha.nombre, codigo_proveedor: l.aprender.codigo_proveedor, descripcion: l.aprender.descripcion || l.descripcion, producto_id: p.id, factor: Number(l.aprender.factor), usuario }, t);
      }
    }
    const itemsOrden = items.map(({ p, l }) => ({ producto_id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, cantidad: Number(l.cantidad), precio: Math.round(Number(l.precio)),
      ...(l.presentacion ? { presentacion: String(l.presentacion).slice(0, 120) } : {}) }));
    const repartos = items.map(({ l }) => l.reparto);
    const netoLineas = itemsOrden.reduce((s, i) => s + i.precio * i.cantidad, 0);
    const netoGastos = gastoLineas.reduce((s, l) => s + Number(l.precio) * Number(l.cantidad), 0);
    let neto = Number(b.neto) > 0 ? Math.round(Number(b.neto)) : Math.round(netoLineas + netoGastos);
    let iva = Number(b.iva) >= 0 && b.iva !== "" && b.iva != null ? Math.round(Number(b.iva)) : Math.round(neto * 0.19);
    let total = Number(b.total) > 0 ? Math.round(Number(b.total)) : neto + iva;
    // Boleta: no da crédito de IVA, así que el costo de la compra es el total pagado
    if (boleta) { neto = total; iva = 0; }
    const vence = sumarDias(fecha, ficha.plazo_pago_dias || 0);

    // Gastos de la misma factura: cada uno con su parte del neto, del IVA (crédito fiscal) y del total; el resto es la compra
    const gastos = [];
    const archivoFactura = b.archivo_token ? pendientes.get(b.archivo_token) : null;
    if (gastoLineas.length) {
      const base = netoLineas + netoGastos || 1;
      const sinCompra = !items.length;
      let restoN = neto, restoI = iva, restoT = total;
      for (const [n, l] of gastoLineas.entries()) {
        const ultimo = sinCompra && n === gastoLineas.length - 1; // si no hay compra, el último gasto se lleva el redondeo
        const prop = (Number(l.precio) * Number(l.cantidad)) / base;
        const gN = ultimo ? restoN : Math.round(neto * prop), gI = ultimo ? restoI : Math.round(iva * prop), gT = ultimo ? restoT : Math.round(total * prop);
        restoN -= gN; restoI -= gI; restoT -= gT;
        const d = l.destino || {};
        const vG = Number(d.venta_id) ? await Venta.findByPk(Number(d.venta_id), { transaction: t, attributes: ["id", "numero", "empresa"] }) : null;
        const g = await Gasto.create({
          fecha, tipo: TIPOS_GASTO.includes(d.gasto_tipo) ? d.gasto_tipo : "general", monto: gT, iva: gI,
          descripcion: [String(d.descripcion || l.descripcion || "").trim(), ficha.nombre].filter(Boolean).join(" · ").slice(0, 250),
          venta_id: vG?.id || null, empresa: ["kenott", "tactics"].includes(b.empresa) ? b.empresa : vG?.empresa || null,
          comprobante: `${boleta ? "BOL" : "FACT"} ${folio}`.slice(0, 100), creado_por: usuario,
          origen: `Línea ${n + 1} de ${doc} · ${ficha.nombre}`.slice(0, 150),
        }, { transaction: t });
        if (archivoFactura) await DocumentoCompra.create({ gasto_id: g.id, folio, fecha, monto: total, nombre_archivo: archivoFactura.nombre, mime: archivoFactura.mime, datos: archivoFactura.buf, creado_por: usuario }, { transaction: t });
        await registrar({ usuario, tabla: "gastos", registro_id: g.id, campo: "creado", despues: `${g.descripcion} ${pesos(gT)}`, motivo: `Desde ${doc} (línea de la factura)${vG ? ` · venta ${vG.numero}` : ""}` }, t);
        gastos.push({ id: g.id, descripcion: g.descripcion, monto: gT, iva: gI, venta: vG?.numero || null });
        // "Dejar en catálogo": el producto y su precio de este proveedor quedan en el catálogo, sin cargarlo a una venta
        if (d.catalogo && (Number(l.producto_id) || l.nuevo?.nombre)) {
          let pc;
          if (Number(l.producto_id)) pc = await Producto.findByPk(Number(l.producto_id), { transaction: t, lock: t.LOCK.UPDATE });
          else {
            pc = await Producto.create({ codigo: siguiente++, nombre: String(l.nuevo.nombre).trim().toUpperCase(), categoria: "POR CLASIFICAR",
              unidad: unidadDeProducto(l.nuevo.nombre, l.nuevo.unidad || l.unidad), revisar: `Agregado desde ${doc} ${proveedor} por ${usuario} (gasto, sin venta)`.slice(0, 250) }, { transaction: t });
            await registrar({ usuario, tabla: "productos", registro_id: pc.id, campo: "creado", despues: pc.nombre, motivo: `Desde ${doc} ${proveedor} (gasto)` }, t);
            resumen.productos_nuevos++;
          }
          if (pc) {
            const r = await precioDesdeFactura(pc, { proveedor: ficha.nombre, precio: Number(l.precio), fecha, documento: doc, cantidad: Number(l.cantidad), unidad: pc.unidad,
              descripcion: l.descripcion, calce: l.calce, origen, usuario, motivo: `Desde ${doc} (gasto sin venta)` }, t);
            resumen.precios++;
            if (r?.alza) resumen.alzas.push(r.alza);
          }
        }
      }
      resumen.gastos = gastos;
      if (sinCompra) {
        if (archivoFactura) pendientes.delete(b.archivo_token);
        await fotoRegistro();
        return { orden: null, gastos, resumen };
      }
      neto = restoN; iva = restoI; total = restoT;
    }

    // Reparto entre ventas: una compra por venta (mismo N° de factura). La parte principal es la de la orden o la venta desde donde se sube.
    let orden;
    const ordenPrevia = b.orden_id ? await OrdenCompra.findByPk(b.orden_id, { transaction: t, lock: t.LOCK.UPDATE }) : null;
    const ventaBase = Number(b.venta_id) || ordenPrevia?.venta_id || null;
    const partes = dividir(itemsOrden.map((it, k) => ({ ...it, reparto: repartos[k] })), { neto, iva, total, principal: ventaBase, ventaPorDefecto: ventaBase });
    const p0 = partes[0];
    // Compra existente elegida para cada venta de destino ("otra venta → compra abierta")
    const ordenElegida = async (vid) => {
      const oid = Number(ordenesPorVenta[vid]);
      if (!oid || !vid) return null;
      const o = await OrdenCompra.findByPk(oid, { transaction: t, lock: t.LOCK.UPDATE });
      if (!o || Number(o.venta_id) !== Number(vid) || ["anulada", "recibida"].includes(o.estado)) throw new ErrorNegocio(`La compra elegida para la venta ya no está abierta (${o?.numero || oid})`);
      return o;
    };
    // La compra desde donde se sube recibe su parte solo si le toca algo de la factura
    const ordenP0 = p0.inventario ? null : ordenPrevia && Number(p0.venta_id || 0) === Number(ventaBase || 0) ? ordenPrevia : await ordenElegida(p0.venta_id);
    const ventaId = p0.venta_id;
    const venta = ventaId ? await Venta.findByPk(ventaId, { transaction: t, attributes: ["id", "empresa", "numero"] }) : null;
    const empresa = ["kenott", "tactics"].includes(b.empresa) ? b.empresa : venta?.empresa || null;
    const nota = partes.length > 1 ? ` (1 de ${partes.length})` : "";
    const tipoPago = ["contado", "credito_empresa", "credito_proveedor"].includes(b.tipo_pago) ? b.tipo_pago : "credito_empresa";
    // "Es para:" una línea del pedido o de la venta. Si lo comprado quedó en otro producto del catálogo (se decidió crear
    // uno nuevo o guardar en otro), la línea de la venta pasa a ese producto (la descripción del cliente no cambia),
    // así queda comprada y el catálogo guarda el precio en el producto que de verdad se compró.
    const ventaPara = ventaBase ? await Venta.findByPk(ventaBase, { transaction: t, lock: t.LOCK.UPDATE }) : null;
    // "Complemento de" una línea de la venta (ej. bisagras de una puerta que no estaban cotizadas): se agrega a la venta
    // como componente sin precio de esa línea; su costo es de la venta y queda comprado
    // También puede ser complemento de una línea de OTRA venta (l.para.venta_id): se agrega a esa venta
    const vidsComp = [...new Set(items.filter(({ l }) => l.para?.tipo === "complemento").map(({ l }) => Number(l.para.venta_id) || ventaPara?.id || 0))].filter(Boolean);
    for (const vid of vidsComp) {
      const vC = ventaPara && vid === ventaPara.id ? ventaPara : await Venta.findByPk(vid, { transaction: t, lock: t.LOCK.UPDATE });
      if (!vC) continue;
      const vItems = [...vC.items];
      for (const { p, l } of items) {
        if (l.para?.tipo !== "complemento" || (Number(l.para.venta_id) || ventaPara?.id) !== vid) continue;
        const padre = vItems[Number(l.para.indice)];
        if (!padre) { l.para = null; continue; }
        vItems.push({ producto_id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, cantidad: Number(l.cantidad), precio: 0,
          costo: Math.round(Number(l.precio)), proveedor: ficha.nombre, complemento_de: padre.descripcion_cliente || padre.nombre });
        l.para = vC === ventaPara ? { tipo: "venta", indice: vItems.length - 1 } : null;
      }
      await vC.update({ items: vItems, costo_total: require("../services/cuadroCompra").costoItems(vItems) }, { transaction: t });
      vC.items = vItems;
    }
    const cubre = items.map(({ p, l }) => {
      const pa = l.para || null;
      if (!pa) return null;
      const viejo = pa.tipo === "orden" ? ordenPrevia?.items?.[pa.indice]?.producto_id : ventaPara?.items?.[pa.indice]?.producto_id;
      return viejo && Number(viejo) !== p.id ? { viejo: Number(viejo), pa, p, l } : null;
    });
    if (ventaPara && cubre.some(Boolean)) {
      const vItems = [...ventaPara.items];
      const tocadas = new Set();
      for (const c of cubre.filter(Boolean)) {
        // Desde una compra (no la línea de la venta): si varias líneas tienen el mismo N° (TAPA 1X4 y TABLA 1X8 con el mismo
        // producto de referencia) se elige la que más se parece a lo facturado y con la misma cantidad, no la primera
        let k = c.pa.tipo === "venta" ? c.pa.indice : -1;
        if (k < 0) {
          const pal = (x) => new Set(String(x || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Z0-9/]+/g, " ").split(" ").filter((w) => w.length >= 2 || /\d/.test(w)));
          const fac = pal(`${c.l.descripcion || ""} ${c.p.nombre}`);
          const cant = Number(c.l.cantidad) || 0;
          let mejor = -1; let pts = -1;
          vItems.forEach((it, j) => {
            if (tocadas.has(j) || Number(it.producto_id) !== c.viejo) return;
            const w = pal(it.descripcion_cliente || it.nombre);
            const pt = [...w].filter((x) => fac.has(x)).length + (Math.abs(Number(it.cantidad) - cant) < 0.001 ? 2 : 0);
            if (pt > pts) { pts = pt; mejor = j; }
          });
          k = mejor;
        }
        const it = vItems[k];
        if (!it || Number(it.producto_id) !== c.viejo) continue;
        tocadas.add(k);
        vItems[k] = { ...it, producto_id: c.p.id, codigo: c.p.codigo, nombre: c.p.nombre, costo: Math.round(Number(c.l.precio)), proveedor: ficha.nombre,
          cambio: { antes: it.nombre, fecha: String(fecha).slice(0, 10), motivo: `Comprado como ${c.p.nombre} (${doc} ${ficha.nombre})` } };
      }
      if (tocadas.size) {
        await ventaPara.update({ items: vItems, costo_total: require("../services/cuadroCompra").costoItems(vItems) }, { transaction: t });
        resumen.lineas_venta_cambiadas = [...tocadas].length;
      }
    }
    // Líneas para una línea de OTRA venta (destino otra venta, o una compra abierta de otra venta): esa línea queda
    // con el producto de la factura si tenía otro N° del catálogo; se recuerda el N° anterior para dar por recibido lo pedido
    const viejoEn = new Map(); // venta_id → Map(producto nuevo → producto anterior)
    const porVentaOtra = new Map();
    for (const it of items) { const c = it.l.cubre_otra; if (c && Number(c.venta_id) && Number(c.venta_id) !== Number(ventaPara?.id || 0)) { const k = Number(c.venta_id); porVentaOtra.set(k, [...(porVentaOtra.get(k) || []), it]); } }
    for (const [vid, lista] of porVentaOtra) {
      const vW = await Venta.findByPk(vid, { transaction: t, lock: t.LOCK.UPDATE });
      if (!vW) continue;
      const vItems = [...(vW.items || [])];
      const tocadas = new Set();
      for (const { p, l } of lista) {
        const c = l.cubre_otra;
        let k = c.indice != null && c.indice !== "" ? Number(c.indice) : -1;
        if (k < 0 || !vItems[k]) k = vItems.findIndex((it, j) => !tocadas.has(j) && Number(it.producto_id) === Number(c.producto_id));
        const it = vItems[k];
        if (!it) continue;
        tocadas.add(k);
        if (Number(it.producto_id) === p.id) continue;
        const m = viejoEn.get(vid) || new Map(); m.set(p.id, Number(it.producto_id)); viejoEn.set(vid, m);
        vItems[k] = { ...it, producto_id: p.id, codigo: p.codigo, nombre: p.nombre, costo: Math.round(Number(l.precio)), proveedor: ficha.nombre,
          cambio: { antes: it.nombre, fecha: String(fecha).slice(0, 10), motivo: `Comprado como ${p.nombre} (${doc} ${ficha.nombre})` } };
      }
      if (viejoEn.has(vid)) await vW.update({ items: vItems, costo_total: require("../services/cuadroCompra").costoItems(vItems) }, { transaction: t });
    }
    if (b.orden_id && !ordenPrevia) throw new ErrorNegocio("Compra no encontrada", 404);
    if (ordenP0) {
      orden = ordenP0;
      if (orden.estado === "anulada") throw new ErrorNegocio("La compra está anulada");
      // Lo pedido que no vino en la factura (sin stock o vino menos): vuelve a "por comprar" en el cuadro de la venta
      const llego = new Map();
      itemsOrden.forEach((it, k) => { const pid = cubre[k]?.viejo || it.producto_id; llego.set(pid, (llego.get(pid) || 0) + Number(it.cantidad)); });
      const noVinieron = [];
      for (const it of orden.items || []) {
        if (!it.producto_id) continue;
        const hay = llego.get(it.producto_id) || 0;
        const usa = Math.min(hay, Number(it.cantidad)); llego.set(it.producto_id, hay - usa);
        const casi = !Number.isInteger(Math.round(usa * 1000) / 1000) && usa >= Number(it.cantidad) * 0.97; // presentación (cajas de m²…)
        if (usa < Number(it.cantidad) && !casi) noVinieron.push({ producto_id: it.producto_id, nombre: it.nombre, cantidad: Number(it.cantidad) - usa, pedido: Number(it.cantidad) });
      }
      resumen.no_vinieron = noVinieron;
      await orden.update({
        no_vinieron: noVinieron.length ? noVinieron : null,
        proveedor_id: ficha.id, proveedor_nombre: ficha.nombre, items: p0.items, subtotal: p0.neto, iva: p0.iva, total: p0.total, tipo_pago: tipoPago,
        documento: boleta ? `BOL ${folio}` : folio, fecha_factura: fecha, empresa: empresa || orden.empresa,
        estado: "recibida", fecha_recepcion: orden.fecha_recepcion || new Date(),
        fecha_vencimiento: orden.fecha_vencimiento || vence,
        venta_id: venta ? venta.id : orden.venta_id,
      }, { transaction: t });
    } else {
      orden = await OrdenCompra.create({
        proveedor_id: ficha.id, proveedor_nombre: ficha.nombre, venta_id: venta?.id || null, fecha,
        items: p0.items, subtotal: p0.neto, iva: p0.iva, total: p0.total, documento: boleta ? `BOL ${folio}` : folio, fecha_factura: fecha, empresa, tipo_pago: tipoPago,
        estado: "recibida", fecha_recepcion: new Date(), fecha_vencimiento: vence, destino: p0.inventario ? "inventario" : null,
        notas: (p0.inventario ? "📦 Para inventario (bodega de materiales)" : b.gasto_id ? "Registrada desde Gastos (compra de materiales)" : `Registrada desde la ${boleta ? "boleta" : "factura"} del proveedor`) + nota, creado_por: usuario,
      }, { transaction: t });
      await orden.update({ numero: numeroCompra(orden.id) }, { transaction: t });
    }
    // Líneas de la venta elegidas directo ("Es para" una línea que no estaba en esta compra): si estaban pedidas en otra
    // compra aún no recibida de la misma venta, se quitan de esa compra para no comprarlas dos veces
    if (ventaPara) {
      const quitar = new Map();
      items.forEach(({ p, l }, k) => {
        if (l.para?.tipo !== "venta") return;
        const pid = Number(cubre[k]?.viejo || p.id);
        quitar.set(pid, (quitar.get(pid) || 0) + Number(l.cantidad));
      });
      if (quitar.size) {
        const abiertas = await OrdenCompra.findAll({ where: { venta_id: ventaPara.id, id: { [Op.ne]: orden.id }, estado: { [Op.notIn]: ["anulada", "recibida"] } }, transaction: t, lock: t.LOCK.UPDATE });
        for (const o of abiertas) {
          let cambio = false;
          const its = (o.items || []).map((it) => {
            const q = quitar.get(Number(it.producto_id)) || 0;
            if (!q) return it;
            const usa = Math.min(q, Number(it.cantidad)); quitar.set(Number(it.producto_id), q - usa); cambio = true;
            return { ...it, cantidad: Number(it.cantidad) - usa };
          }).filter((it) => Number(it.cantidad) > 0);
          if (!cambio) continue;
          const { calcularTotales } = require("../services/erp");
          await o.update(its.length ? { items: its, ...calcularTotales(its) }
            : { items: its, ...calcularTotales(its), estado: "anulada", notas: `${o.notas ? `${o.notas} · ` : ""}Sin productos: se compraron en ${orden.numero} (${doc})` }, { transaction: t });
          await registrar({ usuario, tabla: "ordenes_compra", registro_id: o.id, campo: "items", despues: its.length ? `${its.length} líneas` : "anulada", motivo: `Productos comprados en ${orden.numero} (${doc} ${ficha.nombre})` }, t);
          (resumen.compras_ajustadas = resumen.compras_ajustadas || []).push({ numero: o.numero, anulada: !its.length });
        }
      }
    }

    // Las otras partes: una compra por venta (o sin venta), con el mismo documento
    const otras = [];
    if (partes.length > 1) {
      const grupo = `F${orden.id}`;
      await orden.update({ factura_grupo: grupo }, { transaction: t });
      for (const [n, pt] of partes.slice(1).entries()) {
        const v2 = pt.venta_id ? await Venta.findByPk(pt.venta_id, { transaction: t, attributes: ["id", "empresa", "numero"] }) : null;
        const abierta = pt.inventario ? null : await ordenElegida(pt.venta_id);
        if (abierta) {
          // Compra abierta de esa venta: recibe lo que vino; lo pedido que no vino vuelve a "por comprar"
          const llego = new Map(); const viejos = viejoEn.get(Number(pt.venta_id)) || new Map();
          pt.items.forEach((it) => { const pid = viejos.get(it.producto_id) || it.producto_id; llego.set(pid, (llego.get(pid) || 0) + Number(it.cantidad)); });
          const noVino = (abierta.items || []).filter((it) => it.producto_id && (llego.get(it.producto_id) || 0) < Number(it.cantidad) * 0.97)
            .map((it) => ({ producto_id: it.producto_id, nombre: it.nombre, cantidad: Number(it.cantidad) - (llego.get(it.producto_id) || 0), pedido: Number(it.cantidad) }));
          await abierta.update({ no_vinieron: noVino.length ? noVino : null, proveedor_id: ficha.id, proveedor_nombre: ficha.nombre, items: pt.items, subtotal: pt.neto, iva: pt.iva, total: pt.total,
            documento: boleta ? `BOL ${folio}` : folio, fecha_factura: fecha, empresa: empresa || abierta.empresa, estado: "recibida", fecha_recepcion: abierta.fecha_recepcion || new Date(),
            fecha_vencimiento: abierta.fecha_vencimiento || vence, factura_grupo: grupo, tipo_pago: tipoPago }, { transaction: t });
          otras.push(abierta);
          continue;
        }
        const o2 = await OrdenCompra.create({
          proveedor_id: ficha.id, proveedor_nombre: ficha.nombre, venta_id: v2?.id || null, fecha,
          items: pt.items, subtotal: pt.neto, iva: pt.iva, total: pt.total, documento: boleta ? `BOL ${folio}` : folio, fecha_factura: fecha,
          empresa: empresa || v2?.empresa || null, estado: "recibida", fecha_recepcion: new Date(), fecha_vencimiento: vence, factura_grupo: grupo, tipo_pago: tipoPago,
          destino: pt.inventario ? "inventario" : null,
          notas: pt.inventario ? `📦 Para inventario (bodega de materiales) · ${doc} (${n + 2} de ${partes.length})` : `${doc} repartida entre ventas (${n + 2} de ${partes.length})`, creado_por: usuario,
        }, { transaction: t });
        await o2.update({ numero: numeroCompra(o2.id) }, { transaction: t });
        otras.push(o2);
      }
      resumen.reparto = [orden, ...otras].map((o, k) => ({ numero: o.numero, venta_id: o.venta_id, total: Number(o.total), parte: k + 1 }));
    }

    // Precios al catálogo con la fecha de la factura (una línea dividida en dos guarda su precio una sola vez)
    const yaPrecio = new Set();
    for (const { p, l } of items) {
      const kp = `${p.id}|${Math.round(Number(l.precio))}`;
      if (yaPrecio.has(kp)) continue;
      yaPrecio.add(kp);
      const r = await precioDesdeFactura(p, {
        proveedor: ficha.nombre, precio: Number(l.precio), fecha, documento: doc, cantidad: l.cantidad, unidad: l.unidad,
        descripcion: l.descripcion, marca: l.marca, calce: l.calce, origen, usuario, motivo: `${doc} ${ficha.nombre} (${orden.numero})`, confirmado: l.precio_confirmado,
      }, t);
      if (r.dudoso) { (resumen.dudosos = resumen.dudosos || []).push(r.dudoso); continue; }
      resumen.precios++;
      if (r.antes !== r.despues) resumen.cambios_precio.push({ codigo: p.codigo, nombre: p.nombre, antes: r.antes, despues: r.despues, proveedor: p.proveedor });
      if (r.alza) resumen.alzas.push(r.alza);
    }

    // Venía de Gastos: el gasto se reemplaza por esta compra (para no contarlo dos veces)
    if (b.gasto_id) {
      const g = await Gasto.findByPk(b.gasto_id, { transaction: t });
      if (g) {
        await registrar({ usuario, tabla: "gastos", registro_id: g.id, campo: "pasado_a_compra", antes: `${g.descripcion || ""} ${pesos(g.monto)}`, despues: orden.numero, motivo: "Era compra de materiales" }, t);
        await require("../models/DocumentoBandeja").update({ gasto_id: null, orden_id: orden.id }, { where: { gasto_id: g.id }, transaction: t });
        await g.destroy({ transaction: t });
      }
    }

    // PDF guardado en la compra
    const archivo = archivoFactura;
    if (archivo) {
      for (const o of [orden, ...otras]) await DocumentoCompra.create({ orden_id: o.id, folio, fecha, monto: total, nombre_archivo: archivo.nombre, mime: archivo.mime, datos: archivo.buf, creado_por: usuario }, { transaction: t });
      pendientes.delete(b.archivo_token);
    }
    // Lo que ya llegó sale de las órdenes pedidas (borrador) de cada venta tocada: nada queda pedido dos veces
    const { reconciliarPedidos } = require("../services/reconciliar");
    for (const vid of new Set([orden, ...otras].map((o) => o?.venta_id).filter(Boolean))) {
      const tc = await reconciliarPedidos(vid, t, `se compró en ${orden.numero} (${doc})`);
      for (const n of tc) (resumen.compras_ajustadas = resumen.compras_ajustadas || []).push({ numero: n.split(" ")[0], anulada: /descartada/.test(n) });
    }
    await fotoRegistro();
    return { orden, resumen };
  });
  await marcarProcesado(b.bandeja_id, { orden_id: out.orden?.id || null, gasto_id: out.orden ? null : out.gastos?.[0]?.id || null }, req);
  // Ventas que con esta factura quedaron con todo el material: se ofrece confirmar "productos listos"
  let listas = [];
  try { listas = await require("../services/cuadroCompra").materialCompleto([out.orden?.venta_id, ...((out.resumen?.reparto || []).map((x) => x.venta_id))]); } catch { /* solo aviso */ }
  res.json({ ok: true, data: { orden: out.orden, ...out.resumen, ventas_completas: listas } });
});

// GET /api/ordenes-compra/registros?orden_id=|bandeja_id=  — registro de factura vigente (para deshacerlo)
const verRegistro = handler(async (req, res) => {
  const reg = await regFactura.buscar({ orden_id: req.query.orden_id, bandeja_id: req.query.bandeja_id });
  if (!reg) return res.json({ ok: true, data: null });
  const rev = await regFactura.revisar(reg);
  res.json({ ok: true, data: { id: reg.id, folio: reg.folio, proveedor: reg.proveedor, total: Number(reg.total) || null, creado_por: reg.creado_por, createdAt: reg.createdAt,
    gastos: (reg.creados?.gastos || []).length, orden_id: Number(req.query.orden_id) || reg.orden_id || null, ...rev } });
});

// POST /api/ordenes-compra/registros/:id/deshacer  { motivo, confirmar }
const deshacerRegistro = handler(async (req, res) => {
  const reg = await require("../models/RegistroFactura").findByPk(req.params.id);
  if (!reg) throw new ErrorNegocio("Registro no encontrado", 404);
  const r = await regFactura.deshacer(reg, { usuario: firma(req), motivo: String(req.body?.motivo || "").trim(), confirmar: !!req.body?.confirmar });
  if (r.releer && r.bandeja_id) require("./bandejaController").leerEnFondo(r.bandeja_id, firma(req));
  res.json({ ok: true, data: r });
});

// El documento de la bandeja con que se registró queda procesado (con su compra o gasto)
async function marcarProcesado(id, datos, req) {
  if (!Number(id)) return;
  await require("../models/DocumentoBandeja").update({ estado: "procesado", ...datos, procesado_por: firma(req), procesado_en: new Date() }, { where: { id: Number(id) } }).catch(() => {});
}

// POST /api/ordenes-compra/factura/gasto
// { archivo_token, venta_id, tipo, descripcion, proveedor, documento, tipo_documento, fecha, empresa, total, iva }
// Un documento que no es mercadería (flete, combustible, peajes, otros) queda como gasto de la venta, con su archivo.
const registrarGasto = handler(async (req, res) => {
  const b = req.body || {};
  const total = Math.round(Number(b.total) || 0);
  if (!(total > 0)) throw new ErrorNegocio("Indica el monto total del documento");
  const boleta = b.tipo_documento === "boleta";
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha || "") ? b.fecha : hoyISO();
  const venta = Number(b.venta_id) ? await Venta.findByPk(Number(b.venta_id), { attributes: ["id", "numero", "empresa"] }) : null;
  const TIPOS = TIPOS_GASTO;
  const usuario = firma(req);
  const folio = String(b.documento || "").trim();
  await require("../services/duplicados").revisarDuplicado(b, { monto: total, comprobante: folio, empresa: b.empresa || venta?.empresa, venta_id: venta?.id });
  const g = await sequelize.transaction(async (t) => {
    const gasto = await Gasto.create({
      fecha, tipo: TIPOS.includes(b.tipo) ? b.tipo : "general", monto: total,
      iva: boleta ? 0 : Number(b.iva) >= 0 && b.iva !== "" && b.iva != null ? Math.round(Number(b.iva)) : Math.round(total - total / 1.19),
      descripcion: [String(b.descripcion || "").trim(), b.proveedor ? normProv(b.proveedor) : null].filter(Boolean).join(" · ").slice(0, 250) || "Gasto",
      venta_id: venta?.id || null, empresa: ["kenott", "tactics"].includes(b.empresa) ? b.empresa : venta?.empresa || null,
      comprobante: folio ? `${boleta ? "BOL" : "FACT"} ${folio}`.slice(0, 100) : null, creado_por: usuario,
      origen: (Number(b.bandeja_id) ? "Documento como gasto (📥 Documentos)" : venta ? `Documento subido en ${venta.numero}` : "Documento como gasto").slice(0, 150),
    }, { transaction: t });
    let archivo = b.archivo_token ? pendientes.get(b.archivo_token) : null;
    // Gasto desde la bandeja de documentos: su archivo queda con el gasto
    if (!archivo && Number(b.bandeja_id)) {
      const doc = await require("../models/DocumentoBandeja").findByPk(Number(b.bandeja_id), { transaction: t });
      if (doc) archivo = { nombre: doc.nombre_archivo, mime: doc.mime, buf: doc.datos };
    }
    if (archivo) {
      await DocumentoCompra.create({ gasto_id: gasto.id, folio: folio || null, fecha, monto: total, nombre_archivo: archivo.nombre, mime: archivo.mime, datos: archivo.buf, creado_por: usuario }, { transaction: t });
      pendientes.delete(b.archivo_token);
    }
    await registrar({ usuario, tabla: "gastos", registro_id: gasto.id, campo: "creado", despues: `${gasto.descripcion} ${pesos(total)}`, motivo: venta ? `Gasto de la venta ${venta.numero}` : "Gasto" }, t);
    return gasto;
  });
  await marcarProcesado(b.bandeja_id, { gasto_id: g.id }, req);
  res.status(201).json({ ok: true, data: g });
});

// GET /api/ordenes-compra/gastos/:gastoId/documento   — el archivo de un gasto
const descargarGasto = handler(async (req, res) => {
  const d = await DocumentoCompra.findOne({ where: { gasto_id: req.params.gastoId }, order: [["id", "DESC"]] });
  if (!d) throw new ErrorNegocio("Documento no encontrado", 404);
  res.setHeader("Content-Type", d.mime);
  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(d.nombre_archivo)}"`);
  res.end(d.datos);
});

// GET /api/ordenes-compra/:id/documentos/:docId
const descargar = handler(async (req, res) => {
  const d = await DocumentoCompra.findOne({ where: { id: req.params.docId, orden_id: req.params.id } });
  if (!d) throw new ErrorNegocio("Documento no encontrado", 404);
  res.setHeader("Content-Type", d.mime);
  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(d.nombre_archivo)}"`);
  res.end(d.datos);
});

// POST /api/ordenes-compra/factura/manual — material de una venta registrado a mano (sin leer archivo), o un gasto que en
// realidad era material ("↔ Conectar a productos"): queda como compra recibida que cubre esas líneas de la venta.
// { venta_id, gasto_id?, proveedor, documento, tipo_documento (factura|boleta), fecha, empresa, tipo_pago, total,
//   lineas: [{ indice, cantidad, precio (neto unitario) }], motivo? }
const compraManual = handler(async (req, res) => {
  const b = req.body || {};
  if (b.gasto_id && !esGerencia(req)) throw new ErrorNegocio("Solo gerencia puede pasar un gasto a compra", 403);
  const proveedor = normProv(b.proveedor || "");
  if (!proveedor) throw new ErrorNegocio("Escribe el proveedor (dónde se compró)");
  const boleta = b.tipo_documento === "boleta";
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha || "") ? b.fecha : hoyISO();
  const folio = String(b.documento || "").trim();
  const usuario = firma(req);
  const out = await sequelize.transaction(async (t) => {
    const venta = await Venta.findByPk(Number(b.venta_id), { transaction: t, lock: t.LOCK.UPDATE });
    if (!venta) throw new ErrorNegocio("Elige la venta");
    const gasto = b.gasto_id ? await Gasto.findByPk(Number(b.gasto_id), { transaction: t, lock: t.LOCK.UPDATE }) : null;
    if (b.gasto_id && !gasto) throw new ErrorNegocio("El gasto ya no existe");
    const items = [];
    for (const l of b.lineas || []) {
      const it = (venta.items || [])[Number(l.indice)];
      const cant = Number(l.cantidad); const precio = Math.round(Number(l.precio));
      if (!it || !it.producto_id || !(cant > 0) || !(precio > 0)) continue;
      const p = await Producto.findByPk(Number(it.producto_id), { transaction: t });
      if (!p) continue;
      items.push({ p, it: { producto_id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, cantidad: cant, precio } });
    }
    if (!items.length) throw new ErrorNegocio("Marca al menos un producto con cantidad y precio");
    const netoL = items.reduce((a, x) => a + x.it.precio * x.it.cantidad, 0);
    // Montos oficiales: los del gasto (si viene de uno) o el total escrito; si no, el de las líneas
    let total = gasto ? Math.round(Number(gasto.monto)) : Number(b.total) > 0 ? Math.round(Number(b.total)) : boleta ? netoL : Math.round(netoL * 1.19);
    let iva = boleta ? 0 : gasto ? Math.round(Number(gasto.iva) || 0) : Math.round(total - total / 1.19);
    let neto = total - iva;
    if (Math.abs(neto - netoL) > Math.max(10, items.length * 2)) throw new ErrorNegocio(`Las líneas suman ${pesos(netoL)} neto y el documento ${pesos(neto)}: usa "Repartir el total"`);
    const ficha = await fichaProveedorFactura(proveedor, {}, t);
    const empresa = ["kenott", "tactics"].includes(b.empresa) ? b.empresa : gasto?.empresa || venta.empresa || null;
    const doc = folio ? `${boleta ? "BOL." : "FACT."} ${folio}` : null;
    const o = await OrdenCompra.create({ proveedor_id: ficha.id, proveedor_nombre: ficha.nombre, venta_id: venta.id, fecha, empresa,
      items: items.map((x) => x.it), subtotal: neto, iva, total, documento: folio || null, fecha_factura: fecha, estado: "recibida", fecha_recepcion: fecha,
      fecha_vencimiento: sumarDias(fecha, ficha.plazo_pago_dias || 0), tipo_pago: ["contado", "credito_empresa", "credito_proveedor"].includes(b.tipo_pago) ? b.tipo_pago : undefined,
      notas: gasto ? `Era el gasto «${gasto.descripcion || ""}» (${pesos(gasto.monto)}), conectado a productos` : "Registrada a mano (sin archivo leído)", creado_por: usuario }, { transaction: t });
    await o.update({ numero: numeroCompra(o.id) }, { transaction: t });
    const origen = await origenDe(ficha.nombre, t);
    for (const { p, it } of items) {
      await precioDesdeFactura(p, { proveedor: ficha.nombre, precio: it.precio, fecha, documento: doc || "registro manual", cantidad: it.cantidad, unidad: p.unidad,
        descripcion: p.nombre, calce: "exacto", origen, usuario, motivo: `${doc || "Registro manual"} ${ficha.nombre} (${o.numero})` }, t);
    }
    if (gasto) {
      await DocumentoCompra.update({ gasto_id: null, orden_id: o.id }, { where: { gasto_id: gasto.id }, transaction: t });
      // El documento de 📥 Documentos que había quedado como ese gasto ahora apunta a la compra
      await require("../models/DocumentoBandeja").update({ gasto_id: null, orden_id: o.id }, { where: { gasto_id: gasto.id }, transaction: t });
      await registrar({ usuario, tabla: "gastos", registro_id: gasto.id, campo: "pasado_a_compra", antes: `${gasto.descripcion || ""} ${pesos(gasto.monto)}`, despues: o.numero, motivo: String(b.motivo || "Era material de la venta").slice(0, 300) }, t);
      await gasto.destroy({ transaction: t });
    }
    // Lo comprado sale de las órdenes pedidas (borrador) de esta venta, para que no quede pedido dos veces
    const tocadas = await require("../services/reconciliar").reconciliarPedidos(venta.id, t, `se compró en ${o.numero}`);
    await require("../models/HistorialVenta").anotar(venta, "paso", `${o.numero} ${ficha.nombre}: ${items.map((x) => `${x.it.cantidad} ${x.it.nombre}`).join(", ")}${gasto ? " (era un gasto)" : " (registro manual)"}${tocadas.length ? ` · sale de ${tocadas.join(", ")}` : ""}`, req, t, b.motivo || null);
    o.tocadas = tocadas;
    return o;
  });
  res.status(201).json({ ok: true, data: { numero: out.numero, id: out.id, ordenes: out.tocadas || [] } });
});

module.exports = { compraManual, verRegistro, deshacerRegistro, leer, archivoPendiente, registrarFactura, registrarGasto, descargar, descargarGasto, precioDesdeFactura };
