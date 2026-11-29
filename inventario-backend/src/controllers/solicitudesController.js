// Solicitudes a gerencia (anular, deshacer, quitar): quien no es gerencia las pide con un motivo; gerencia aprueba y el
// sistema ejecuta la acción con la firma de gerencia, o rechaza con un motivo. Todo queda en el historial.
const { Op } = require("sequelize");
const Solicitud = require("../models/SolicitudGerencia");
const Venta = require("../models/Venta");
const OrdenCompra = require("../models/OrdenCompra");
const { handler, ErrorNegocio } = require("../services/erp");
const { firma, esGerencia } = require("../middlewares/auth");

const ACCIONES = {
  anular_venta: "Anular venta",
  retroceder_venta: "Deshacer último paso de la venta",
  quitar_factura_venta: "Quitar factura de la venta",
  anular_compra: "Anular compra",
  deshacer_registro: "Deshacer registro de factura de compra",
  quitar_nc_compra: "Quitar nota de crédito de compra",
  eliminar_gasto: "Eliminar gasto",
  otro: "Otro cambio",
};

// Ejecuta la acción llamando al mismo controlador que usaría gerencia
async function ejecutar(s, req) {
  const v = () => require("./ventasController");
  const oc = () => require("./ordenesCompraController");
  const fc = () => require("./facturaCompraController");
  const d = s.datos || {};
  const motivo = `${s.motivo} (solicitado por ${s.solicitado_por}; aprobado por gerencia)`;
  const llamadas = {
    anular_venta: () => [v().anularVenta, { id: s.venta_id }, { motivo }],
    retroceder_venta: () => [v().retrocederEtapa, { id: s.venta_id }, { motivo }],
    quitar_factura_venta: () => [v().quitarFactura, { id: s.venta_id, facturaId: d.factura_id }, { motivo }],
    anular_compra: () => [oc().anularOrden, { id: s.orden_id }, { motivo }],
    deshacer_registro: () => [fc().deshacerRegistro, { id: d.registro_id }, { motivo, confirmar: true }],
    quitar_nc_compra: () => [oc().quitarNotaCreditoCompra, { id: s.orden_id, ncId: d.nc_id }, { motivo }],
    eliminar_gasto: () => [require("./gastosController").eliminarGasto, { id: d.gasto_id }, { motivo }],
  };
  if (!llamadas[s.accion]) return { ok: true }; // "otro": gerencia lo hace a mano
  const [fn, params, body] = llamadas[s.accion]();
  let estado = 200; let cuerpo = null;
  const res = { status(c) { estado = c; return this; }, json(j) { cuerpo = j; return this; }, setHeader() {}, send(x) { cuerpo = x; return this; } };
  await fn({ params, body, query: {}, usuario: req.usuario, headers: req.headers }, res);
  if (estado >= 400 || cuerpo?.ok === false) throw new ErrorNegocio(cuerpo?.error || "No se pudo ejecutar la acción");
  return cuerpo;
}

const anotar = async (s, texto, req, motivo) => {
  if (s.venta_id) { const v = await Venta.findByPk(s.venta_id); if (v) await require("../models/HistorialVenta").anotar(v, "paso", texto, req, null, motivo).catch(() => {}); }
  await require("../services/precios").registrar({ usuario: firma(req), tabla: "solicitudes_gerencia", registro_id: s.id, campo: "estado", despues: s.estado, motivo: `${ACCIONES[s.accion]} ${s.referencia || ""}: ${motivo || s.motivo}`.slice(0, 480) }).catch(() => {});
};

// POST /api/solicitudes { accion, venta_id, orden_id, datos, motivo }
const crear = handler(async (req, res) => {
  const b = req.body || {};
  if (!ACCIONES[b.accion]) throw new ErrorNegocio("Acción inválida");
  const motivo = String(b.motivo || "").trim();
  if (motivo.length < 4) throw new ErrorNegocio("Escribe el motivo de la solicitud");
  const venta = b.venta_id ? await Venta.findByPk(b.venta_id, { attributes: ["id", "numero"] }) : null;
  const orden = b.orden_id ? await OrdenCompra.findByPk(b.orden_id, { attributes: ["id", "numero", "venta_id"] }) : null;
  if (!venta && !orden && !b.datos?.registro_id) throw new ErrorNegocio("Indica la venta o la compra");
  const ya = await Solicitud.findOne({ where: { estado: "pendiente", accion: b.accion, venta_id: venta?.id || orden?.venta_id || null, orden_id: orden?.id || null } });
  if (ya) throw new ErrorNegocio("Ya hay una solicitud igual pendiente con gerencia");
  const s = await Solicitud.create({ accion: b.accion, venta_id: venta?.id || orden?.venta_id || null, orden_id: orden?.id || null,
    referencia: String(b.referencia || [orden?.numero, venta?.numero].filter(Boolean).join(" · ")).slice(0, 120), datos: b.datos || null, motivo,
    solicitado_por: firma(req), solicitado_rol: req.usuario?.rol || null });
  await anotar(s, `Solicitó a gerencia: ${ACCIONES[s.accion]}${s.referencia ? ` (${s.referencia})` : ""}`, req, motivo);
  res.status(201).json({ ok: true, data: s });
});

// GET /api/solicitudes?estado=pendiente&venta_id=&orden_id=
const listar = handler(async (req, res) => {
  const where = {};
  if (req.query.estado) where.estado = String(req.query.estado);
  if (req.query.venta_id) where.venta_id = Number(req.query.venta_id);
  if (req.query.orden_id) where.orden_id = Number(req.query.orden_id);
  if (!esGerencia(req) && !req.query.venta_id && !req.query.orden_id) where.solicitado_por = firma(req);
  const lista = await Solicitud.findAll({ where, order: [["id", "DESC"]], limit: 200 });
  res.json({ ok: true, data: lista.map((s) => ({ ...s.toJSON(), accion_texto: ACCIONES[s.accion] })) });
});

// POST /api/solicitudes/:id/resolver { aprobar: bool, respuesta }
const resolver = handler(async (req, res) => {
  const s = await Solicitud.findByPk(req.params.id);
  if (!s) throw new ErrorNegocio("Solicitud no encontrada", 404);
  if (s.estado !== "pendiente") throw new ErrorNegocio("La solicitud ya fue resuelta");
  const aprobar = !!req.body?.aprobar;
  const respuesta = String(req.body?.respuesta || "").trim();
  if (!aprobar && respuesta.length < 3) throw new ErrorNegocio("Escribe por qué se rechaza");
  if (aprobar) {
    try { await ejecutar(s, req); }
    catch (e) { throw new ErrorNegocio(`No se pudo ejecutar: ${e.message}`); }
  }
  await s.update({ estado: aprobar ? "aprobada" : "rechazada", resuelto_por: firma(req), resuelto_en: new Date(), respuesta: respuesta || null, visto: false });
  await anotar(s, `Gerencia ${aprobar ? "aprobó" : "rechazó"}: ${ACCIONES[s.accion]}${s.referencia ? ` (${s.referencia})` : ""}`, req, respuesta || s.motivo);
  res.json({ ok: true, data: s });
});

// POST /api/solicitudes/:id/visto — quien pidió ya vio la respuesta
const visto = handler(async (req, res) => {
  await Solicitud.update({ visto: true }, { where: { id: req.params.id, estado: { [Op.ne]: "pendiente" } } });
  res.json({ ok: true });
});

module.exports = { crear, listar, resolver, visto, ACCIONES };
