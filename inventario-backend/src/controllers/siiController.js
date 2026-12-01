// Facturas y guías emitidas en el portal gratuito del SII (decisión de gerencia, 10-nov-2026: 3 a 5 facturas al mes,
// no se contrata aún un proveedor con API). El sistema NO se conecta al SII ni guarda la clave ni la firma:
//  - GET  /api/ventas/:id/sii                  ficha con los datos que pide el portal, en su orden, para copiar
//  - POST /api/ventas/:id/sii/leer             lee el PDF del documento emitido (Claude) y lo compara con la venta
//  - POST /api/ventas/:id/sii/registrar        registra la factura o la guía y guarda el PDF en la venta
//  - GET  /api/ventas/:id/documentos/:docId    descarga el PDF guardado
const { firma } = require("../middlewares/auth");
const sequelize = require("../../config/database");
const Venta = require("../models/Venta");
const Cliente = require("../models/Cliente");
const Cotizacion = require("../models/Cotizacion");
const Factura = require("../models/Factura");
const DocumentoVenta = require("../models/DocumentoVenta");
const { handler, ErrorNegocio } = require("../services/erp");
const { getParametros } = require("../services/parametros");
const { datosEmpresa } = require("../services/empresas");
const ia = require("../services/ia");

// El PDF leído queda en memoria 30 minutos hasta que se confirme el registro (así no se sube dos veces)
const pendientes = new Map();
const guardarPendiente = (file) => {
  const ahora = Date.now();
  for (const [k, x] of pendientes) if (ahora - x.t > 30 * 60e3) pendientes.delete(k);
  const token = `${ahora.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  pendientes.set(token, { buf: file.buffer, nombre: file.originalname, mime: file.mimetype || "application/pdf", t: ahora });
  return token;
};
const hoy = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
const rutLimpio = (r) => String(r || "").replace(/[^0-9kK]/g, "").toUpperCase();

const ficha = handler(async (req, res) => {
  const v = await Venta.findByPk(req.params.id);
  if (!v) throw new ErrorNegocio("Venta no encontrada", 404);
  const [cli, cot, params, docs] = await Promise.all([
    v.cliente_id ? Cliente.findByPk(v.cliente_id) : null,
    v.cotizacion_id ? Cotizacion.findByPk(v.cotizacion_id, { attributes: ["numero", "empresa", "lugar_entrega", "anterior"] }) : null,
    getParametros(),
    DocumentoVenta.findAll({ where: { venta_id: v.id }, attributes: ["id", "tipo", "folio", "fecha", "monto", "nombre_archivo", "createdAt", "creado_por"], order: [["id", "ASC"]] }),
  ]);
  const emp = datosEmpresa(v.empresa, params);
  // Los componentes (complementos sin precio, ej. bisagras de una puerta) no se facturan
  const items = (v.items || []).filter((i) => !i.complemento_de).map((i, k) => ({
    n: k + 1, descripcion: i.descripcion_cliente || i.nombre, cantidad: Number(i.cantidad), unidad: i.unidad || "",
    precio_neto: Math.round(Number(i.precio)), total_neto: Math.round(Number(i.precio) * Number(i.cantidad)),
  }));
  const falta = Math.round(Number(v.total) - Number(v.monto_facturado || 0));
  // Facturar según la OC (sus líneas, leídas del PDF) o según la cotización (líneas de la venta). Se recuerda por cliente.
  const oc = v.oc_detalle || null;
  const itemsOc = oc ? (oc.lineas || []).map((l, k) => ({ n: k + 1, descripcion: l.descripcion, cantidad: Number(l.cantidad), unidad: l.unidad || "",
    precio_neto: Math.round(Number(l.precio_neto)), total_neto: Math.round(Number(l.total_neto ?? Number(l.precio_neto) * Number(l.cantidad))) })) : null;
  const pref = v.factura_segun || cli?.factura_segun || null;
  const modo = pref === "oc" && itemsOc ? "oc" : pref === "cotizacion" ? "cotizacion" : itemsOc ? "oc" : "cotizacion";
  res.json({ ok: true, data: {
    venta: { id: v.id, numero: v.numero, etapa: v.etapa, estado_factura: v.estado_factura, guia: v.guia_despacho },
    emisor: { empresa: emp.corto || v.empresa, razon_social: emp.nombre, rut: emp.rut, giro: emp.giro, actividad: emp.actividad || null },
    receptor: {
      rut: cli?.rut || null, razon_social: v.cliente_nombre || cli?.nombre || null, giro: cli?.giro || null,
      direccion: cli?.direccion || null, comuna: cli?.comuna || null, contacto: cli?.contacto || null, email: cli?.email || null,
      faltan: [!cli?.rut && "RUT", !cli?.giro && "giro", !cli?.direccion && "dirección", !cli?.comuna && "comuna"].filter(Boolean),
    },
    referencias: { oc: v.orden_compra_cliente || null, id_solicitud: v.id_solicitud || null, cotizacion: cot ? `${cot.empresa === "tactics" ? "Tactics" : "Kenott"} N°${cot.numero}` : null },
    entrega: { lugar: cot?.lugar_entrega || null, comuna: cli?.comuna || null },
    items, items_oc: itemsOc, oc_detalle: oc ? { numero: oc.numero, fecha: oc.fecha, neto: oc.neto, archivo: oc.archivo, cuadra: oc.cuadra } : null,
    modo, modo_cliente: cli?.factura_segun || null, oc_pendiente: !!v.oc_pendiente,
    neto: Math.round(Number(v.subtotal)), iva: Math.round(Number(v.iva)), total: Math.round(Number(v.total)),
    falta_facturar: falta, plazo_pago: v.plazo_pago_dias,
    documentos: docs,
  } });
});

// Compara lo leído con la venta: avisos de RUT, montos y si la factura ya está registrada (no guarda nada)
async function analizar(v, d) {
  const [cli, params] = await Promise.all([v.cliente_id ? Cliente.findByPk(v.cliente_id) : null, getParametros()]);
  const emp = datosEmpresa(v.empresa, params);
  const total = Math.round(Number(d.total) || 0);
  const falta = Math.round(Number(v.total) - Number(v.nc_total || 0) - Number(v.monto_facturado || 0));
  const avisos = [];
  if (d.rut_emisor && emp.rut && rutLimpio(d.rut_emisor) !== rutLimpio(emp.rut)) avisos.push(`El emisor (${d.rut_emisor}) no es ${emp.corto || v.empresa} (${emp.rut}): ¿se emitió con la otra empresa?`);
  if (d.rut_receptor && cli?.rut && rutLimpio(d.rut_receptor) !== rutLimpio(cli.rut)) avisos.push(`El RUT del receptor (${d.rut_receptor} ${d.razon_social_receptor || ""}) no corresponde al cliente de la venta (${cli.rut})`);
  // ¿La factura ya está registrada? (se está subiendo su copia cedible firmada)
  const yaRegistrada = ["factura", "factura_exenta"].includes(d.tipo) && d.folio ? await Factura.findOne({ where: { numero: String(d.folio).trim(), tipo: "factura" } }) : null;
  if (yaRegistrada && yaRegistrada.venta_id !== v.id) avisos.push(`La factura ${d.folio} está registrada en otra venta`);
  else if (yaRegistrada) avisos.push(`La factura ${d.folio} ya está registrada: se guarda como su copia ${d.copia === "cedible" ? "cedible" : "original"} (no se vuelve a sumar)`);
  if (["factura", "factura_exenta"].includes(d.tipo) && !yaRegistrada) {
    if (falta <= 0) avisos.push("La venta ya está facturada completa");
    else if (Math.abs(total - falta) > 2) avisos.push(`Esta factura es por $${total.toLocaleString("es-CL")} y lo que falta facturar de la venta es $${falta.toLocaleString("es-CL")}: quedará como factura parcial o revisa el monto`);
  }
  if (d.tipo === "guia" && total && Math.abs(total - Math.round(Number(v.total))) > 2) avisos.push(`La guía es por $${total.toLocaleString("es-CL")} y la venta por $${Math.round(Number(v.total)).toLocaleString("es-CL")}`);
  if (d.tipo === "guia" && /\d/.test(v.guia_despacho || "") && d.folio && !require("../services/respaldoVenta").guiasDe(v.guia_despacho).includes(String(d.folio).replace(/\D/g, "").replace(/^0+/, ""))) avisos.push(`La venta ya tiene la guía ${v.guia_despacho}: esta (${d.folio}) se suma como otra guía`);
  return { ...d, total, falta_facturar: falta, avisos, ya_registrada: !!yaRegistrada && yaRegistrada.venta_id === v.id };
}

// Lee el PDF y compara con la venta (no guarda nada todavía)
const leer = handler(async (req, res) => {
  const v = await Venta.findByPk(req.params.id);
  if (!v) throw new ErrorNegocio("Venta no encontrada", 404);
  if (!req.file) throw new ErrorNegocio("Adjunta el PDF de la factura o guía emitida en el SII");
  const d = await ia.leerDocumentoSII(req.file, firma(req));
  res.json({ ok: true, data: { ...(await analizar(v, d)), archivo_token: guardarPendiente(req.file), nombre_archivo: req.file.originalname } });
});

// POST /api/ventas/:id/sii/leer-bandeja { bandeja_id } — el documento subido por 📥 Documentos: se usa su lectura (o se lee ahora)
const leerBandeja = handler(async (req, res) => {
  const v = await Venta.findByPk(req.params.id);
  if (!v) throw new ErrorNegocio("Venta no encontrada", 404);
  const DocumentoBandeja = require("../models/DocumentoBandeja");
  const doc = await DocumentoBandeja.findByPk(Number(req.body?.bandeja_id) || 0);
  if (!doc) throw new ErrorNegocio("Documento no encontrado", 404);
  if (doc.documento_venta_id) throw new ErrorNegocio("Este documento ya se registró en una venta");
  const file = { buffer: Buffer.from(doc.datos), originalname: doc.nombre_archivo, mimetype: doc.mime };
  let d = doc.lectura?.sii;
  if (!d) { d = await ia.leerDocumentoSII(file, firma(req)); await doc.update({ lectura: { ...(doc.lectura || {}), sii: d } }); }
  res.json({ ok: true, data: { ...(await analizar(v, d)), archivo_token: guardarPendiente(file), nombre_archivo: doc.nombre_archivo, bandeja_id: doc.id } });
});

// Registra: factura -> se agrega a las facturas de la venta (y al IVA); guía -> N° de guía (habilita el despacho)
const registrar = handler(async (req, res) => {
  const b = req.body || {};
  const tipo = ["factura", "factura_exenta", "guia", "nota_credito", "otro"].includes(b.tipo) ? b.tipo : null;
  if (!tipo) throw new ErrorNegocio("Tipo de documento inválido");
  const folio = String(b.folio || "").trim();
  if (!folio) throw new ErrorNegocio("Falta el N° de folio");
  const venta = await sequelize.transaction(async (t) => {
    const v = await Venta.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!v) throw new ErrorNegocio("Venta no encontrada", 404);
    if (v.estado === "anulada") throw new ErrorNegocio("La venta está anulada");
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha || "") ? b.fecha : hoy();
    const cedible = b.copia === "cedible";
    if (tipo === "factura" || tipo === "factura_exenta") {
      const existe = await Factura.findOne({ where: { numero: folio, tipo: "factura" }, transaction: t });
      if (existe && existe.venta_id !== v.id) throw new ErrorNegocio(`La factura ${folio} ya está registrada en otra venta`);
      if (existe) { /* copia (cedible u original) de una factura ya registrada: solo se guarda el documento */ } else {
      const falta = Math.round(Number(v.total) - Number(v.nc_total || 0) - Number(v.monto_facturado || 0));
      const monto = require("./ventasController").montoConIva(Number(b.monto) || "", falta, v);
      if (!(monto > 0)) throw new ErrorNegocio(falta <= 0 ? "La venta ya está facturada completa" : "Monto inválido");
      if (monto > falta + 2) throw new ErrorNegocio(`El monto supera lo que falta por facturar ($${falta.toLocaleString("es-CL")})`);
      await Factura.create({ venta_id: v.id, numero: folio, fecha, monto, notas: "Emitida en el portal del SII", creado_por: firma(req) }, { transaction: t });
      const { recalcularFacturas } = require("./ventasController");
      await recalcularFacturas(v, t);
      }
    } else if (tipo === "guia") {
      // La guía se suma a las que ya tiene la venta (una venta puede llevar varias guías)
      const { guiasDe, textoGuias } = require("../services/respaldoVenta");
      const actuales = guiasDe(v.guia_despacho);
      const nuevas = guiasDe(folio);
      if (nuevas.some((g) => !actuales.includes(g))) await v.update({ guia_despacho: textoGuias([...actuales, ...nuevas]), ...(v.forma_entrega === "factura" || !v.forma_entrega ? { forma_entrega: "guia_factura" } : {}) }, { transaction: t });
    } else if (tipo === "nota_credito") {
      // Nota de crédito: rebaja (descuento, devolución: la venta vale menos) o reemplaza (anula una factura que se vuelve a emitir)
      const monto = Math.abs(Math.round(Number(b.monto) || 0));
      if (!(monto > 0)) throw new ErrorNegocio("Indica el monto de la nota de crédito");
      if (await Factura.findOne({ where: { numero: folio, tipo: "nota_credito" }, transaction: t })) throw new ErrorNegocio(`La nota de crédito ${folio} ya está registrada`);
      const efecto = b.nc_efecto === "rebaja" ? "rebaja" : "reemplaza";
      await Factura.create({ venta_id: v.id, numero: folio, fecha, monto: -monto, tipo: "nota_credito", referencia: String(b.referencia || "").trim() || null,
        notas: efecto === "rebaja" ? "NC rebaja el valor de la venta" : "NC anula/corrige una factura que se vuelve a emitir", creado_por: firma(req) }, { transaction: t });
      const { recalcularFacturas } = require("./ventasController");
      await recalcularFacturas(v, t);
    }
    await require("../models/HistorialVenta").anotar(v, tipo === "guia" ? "paso" : "factura", `Subió ${tipo === "guia" ? "guía de despacho" : tipo === "nota_credito" ? "nota de crédito" : "factura"}${b.copia === "cedible" ? " (copia cedible" + (b.recepcionada ? " firmada)" : ")") : ""} N° ${folio}`, req, t);
    const archivo = b.archivo_token ? pendientes.get(b.archivo_token) : null;
    if (archivo) {
      const tipoDoc = tipo.startsWith("factura") ? (cedible ? "cedible" : "factura") : tipo === "guia" ? (cedible || b.recepcionada ? "guia_recepcion" : "guia") : tipo;
      const recep = !!b.recepcionada;
      await DocumentoVenta.create({ venta_id: v.id, tipo: tipoDoc, folio, fecha, monto: Math.round(Number(b.monto) || 0) || null,
        recepcionada: recep, recibido_por: recep ? String(b.recibido_por || "").trim().slice(0, 150) || null : null,
        recepcion_fecha: recep && /^\d{4}-\d{2}-\d{2}$/.test(b.recepcion_fecha || "") ? b.recepcion_fecha : null, recepcion_lugar: String(b.recepcion_lugar || "").trim().slice(0, 150) || null, // comentario del documento
        nombre_archivo: String(archivo.nombre || `${tipo}_${folio}.pdf`).slice(0, 200), mime: archivo.mime, datos: archivo.buf, creado_por: firma(req) }, { transaction: t });
      pendientes.delete(b.archivo_token);
      // Subido por 📥 Documentos: queda procesado y enlazado a la venta
      if (b.bandeja_id) {
        const DocumentoBandeja = require("../models/DocumentoBandeja");
        const bd = await DocumentoBandeja.findByPk(Number(b.bandeja_id), { transaction: t });
        const dv = await DocumentoVenta.findOne({ where: { venta_id: v.id, folio }, order: [["id", "DESC"]], attributes: ["id"], transaction: t });
        if (bd) await bd.update({ venta_id: v.id, clase: "venta", documento_venta_id: dv?.id || null, estado: "procesado", procesado_por: firma(req), procesado_en: new Date(), folio, leyendo: false }, { transaction: t });
      }
    }
    return v;
  });
  // Cedible o guía con el acuse firmado y la venta despachada: se ofrece marcar "Cliente recibió" con los datos del acuse
  const ofrecer = b.recepcionada && venta.etapa === "despachada" && tipo !== "nota_credito"
    ? { fecha: /^\d{4}-\d{2}-\d{2}$/.test(b.recepcion_fecha || "") ? b.recepcion_fecha : hoy(), recibido_por: String(b.recibido_por || "").trim() } : null;
  res.json({ ok: true, data: { id: venta.id, numero: venta.numero, estado_factura: venta.estado_factura, guia: venta.guia_despacho, ofrecer_entrega: ofrecer } });
});

// POST /api/ventas/:id/oc   (PDF o foto de la OC del cliente) -> lee sus líneas y las guarda para facturar según la OC
const cargarOC = handler(async (req, res) => {
  const v = await Venta.findByPk(req.params.id);
  if (!v) throw new ErrorNegocio("Venta no encontrada", 404);
  if (!req.file) throw new ErrorNegocio("Adjunta el PDF de la orden de compra");
  const r = await ia.extraerDocumentoProveedor(req.file, firma(req));
  const lineas = r.lineas.map((l) => ({ descripcion: l.descripcion, cantidad: Number(l.cantidad), unidad: l.unidad || "",
    precio_neto: Math.round(Number(l.precio_neto) || 0), total_neto: Math.round(Number(l.total_linea) || Number(l.precio_neto) * Number(l.cantidad)) }));
  const neto = lineas.reduce((s, l) => s + l.total_neto, 0);
  const numero = String(r.encabezado.numero_documento || "").trim() || v.orden_compra_cliente || null;
  await sequelize.transaction(async (t) => {
    const cambios = { oc_detalle: { numero, fecha: r.encabezado.fecha, lineas, neto, archivo: req.file.originalname, cuadra: Math.abs(neto - Number(v.subtotal)) <= Math.max(2, Number(v.subtotal) * 0.01) } };
    // Si la OC estaba pendiente y el documento trae su N°, queda registrada
    if (v.oc_pendiente && numero) Object.assign(cambios, { orden_compra_cliente: numero, oc_pendiente: false });
    await v.update(cambios, { transaction: t });
    await DocumentoVenta.create({ venta_id: v.id, tipo: "oc", folio: numero, fecha: r.encabezado.fecha, monto: neto || null,
      nombre_archivo: String(req.file.originalname || `OC_${numero || v.numero}.pdf`).slice(0, 200), mime: req.file.mimetype || "application/pdf", datos: req.file.buffer, creado_por: firma(req) }, { transaction: t });
    await require("../models/HistorialVenta").anotar(v, "paso", `Cargó la OC${numero ? ` N° ${numero}` : ""} (${lineas.length} línea(s))`, req, t);
  });
  res.json({ ok: true, data: { numero, lineas: lineas.length, neto, venta_neto: Math.round(Number(v.subtotal)) } });
});

// POST /api/ventas/:id/sii/modo   { modo: "oc" | "cotizacion" }  -> se recuerda en el cliente para la próxima factura
const guardarModo = handler(async (req, res) => {
  const v = await Venta.findByPk(req.params.id);
  if (!v) throw new ErrorNegocio("Venta no encontrada", 404);
  const modo = req.body?.modo === "oc" ? "oc" : "cotizacion";
  await v.update({ factura_segun: modo });
  if (v.cliente_id) await Cliente.update({ factura_segun: modo }, { where: { id: v.cliente_id } });
  res.json({ ok: true, data: { modo } });
});

const descargar = async (req, res) => {
  try {
    const d = await DocumentoVenta.findOne({ where: { id: req.params.docId, venta_id: req.params.id } });
    if (!d) return res.status(404).json({ ok: false, error: "Documento no encontrado" });
    res.setHeader("Content-Type", d.mime);
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(d.nombre_archivo)}"`);
    res.end(d.datos);
  } catch (e) { console.error(e); res.status(500).json({ ok: false, error: "No se pudo descargar" }); }
};

module.exports = { ficha, leer, leerBandeja, analizar, registrar, descargar, cargarOC, guardarModo };
