// Documentos de venta (factura, guía, nota de crédito emitidas en el SII) subidos por 📥 Documentos:
// se leen al subirlos y se sugiere a qué venta pertenecen. Se registran con el mismo flujo que "Subir factura / guía del SII".
const { Op } = require("sequelize");
const DocumentoBandeja = require("../models/DocumentoBandeja");
const Venta = require("../models/Venta");
const Cliente = require("../models/Cliente");
const Factura = require("../models/Factura");

const rut = (r) => String(r || "").replace(/[^0-9kK]/g, "").toUpperCase();
const alfa = (x) => String(x || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
const num = (x) => String(x || "").replace(/\D/g, "").replace(/^0+/, "");

// { venta_id, venta_numero, cliente, motivo } o null
async function sugerirVenta(d, params) {
  // 1. La factura ya registrada (se sube su cedible)
  if (d.folio && ["factura", "factura_exenta"].includes(d.tipo)) {
    const f = await Factura.findOne({ where: { numero: String(d.folio).trim(), tipo: "factura" } });
    if (f) { const v = await Venta.findByPk(f.venta_id, { attributes: ["id", "numero", "cliente_nombre"] }); if (v) return { venta_id: v.id, venta_numero: v.numero, cliente: v.cliente_nombre, motivo: `la factura ${d.folio} ya está registrada en ${v.numero}` }; }
  }
  const ventas = await Venta.findAll({ where: { estado: { [Op.ne]: "anulada" } }, attributes: ["id", "numero", "cliente_nombre", "cliente_id", "orden_compra_cliente", "id_solicitud", "total", "monto_facturado", "nc_total", "empresa", "guia_despacho", "etapa"], order: [["id", "DESC"]], limit: 400 });
  // 2. La guía ya anotada en una venta
  if (d.tipo === "guia" && num(d.folio)) {
    const { guiasDe } = require("./respaldoVenta");
    const v = ventas.find((x) => guiasDe(x.guia_despacho).includes(num(d.folio)));
    if (v) return { venta_id: v.id, venta_numero: v.numero, cliente: v.cliente_nombre, motivo: `la guía ${d.folio} es de ${v.numero}` };
  }
  // 3. Puntaje: OC referenciada, RUT del cliente, empresa emisora y monto
  const clientes = await Cliente.findAll({ where: { id: [...new Set(ventas.map((v) => v.cliente_id).filter(Boolean))] }, attributes: ["id", "rut"] });
  const rutCli = new Map(clientes.map((c) => [c.id, rut(c.rut)]));
  const oc = alfa(d.referencia_oc);
  const total = Math.round(Number(d.total) || 0);
  const empresaEmisora = (() => {
    if (!d.rut_emisor || !params) return null;
    const r = rut(d.rut_emisor);
    if (r && r === rut(params.tactics_rut)) return "tactics";
    if (r && r === rut(params.empresa_rut)) return "kenott";
    return null;
  })();
  let mejor = null;
  for (const v of ventas) {
    let p = 0; const por = [];
    if (oc && oc.length >= 5 && [v.orden_compra_cliente, v.id_solicitud].some((x) => alfa(x) && (alfa(x) === oc || alfa(x).includes(oc) || oc.includes(alfa(x))))) { p += 6; por.push(`OC ${d.referencia_oc}`); }
    if (d.rut_receptor && rutCli.get(v.cliente_id) && rutCli.get(v.cliente_id) === rut(d.rut_receptor)) { p += 3; por.push("RUT del cliente"); }
    if (empresaEmisora && (v.empresa || "kenott") === empresaEmisora) p += 1;
    const falta = Math.round(Number(v.total) - Number(v.nc_total || 0) - Number(v.monto_facturado || 0));
    if (total && (Math.abs(total - falta) <= 2 || Math.abs(total - Math.round(Number(v.total))) <= 2)) { p += 3; por.push("monto"); }
    if (p >= 4 && (!mejor || p > mejor.p)) mejor = { p, v, por };
  }
  return mejor ? { venta_id: mejor.v.id, venta_numero: mejor.v.numero, cliente: mejor.v.cliente_nombre, motivo: mejor.por.join(", ") } : null;
}

// Lee el documento en segundo plano y deja la lectura y la venta sugerida
function leerEnFondo(id, usuario) {
  setImmediate(async () => {
    const doc = await DocumentoBandeja.findByPk(id);
    if (!doc) return;
    try {
      const ia = require("./ia");
      const d = await ia.leerDocumentoSII({ buffer: Buffer.from(doc.datos), originalname: doc.nombre_archivo, mimetype: doc.mime }, usuario);
      const params = await require("./parametros").getParametros().catch(() => null);
      const sug = await sugerirVenta(d, params);
      await doc.update({ leyendo: false, error_lectura: null, lectura: { ...(doc.lectura || {}), sii: d }, folio: d.folio ? String(d.folio).slice(0, 50) : doc.folio,
        fecha_documento: /^\d{4}-\d{2}-\d{2}$/.test(d.fecha || "") ? d.fecha : doc.fecha_documento, total: Number(d.total) || doc.total,
        venta_id: doc.venta_id || sug?.venta_id || null, sugerencia: sug ? { ...sug } : doc.sugerencia });
    } catch (e) {
      await doc.update({ leyendo: false, error_lectura: String(e.message || e).slice(0, 480) });
    }
  });
}

module.exports = { sugerirVenta, leerEnFondo };
