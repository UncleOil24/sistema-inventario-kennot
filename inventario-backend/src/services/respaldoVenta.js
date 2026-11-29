// Respaldo de una venta: en qué etapa va, qué documentos de entrega faltan según su forma de entrega
// (factura sin guía / guía y factura / solo guía) y si la factura está apta para factoring (cedible firmada).
// Se calcula de a muchas ventas a la vez (lista de ventas).
const { Op } = require("sequelize");
const Factura = require("../models/Factura");
const DocumentoVenta = require("../models/DocumentoVenta");
const OrdenCompra = require("../models/OrdenCompra");

const TIPOS_RESPALDO = { cedible: "Factura cedible recepcionada", guia_recepcion: "Guía de despacho recepcionada", recepcion: "Recepción conforme / acta", otro_respaldo: "Otro respaldo" };
const norm = (f) => String(f || "").replace(/\D/g, "").replace(/^0+/, "");
const FORMAS = { factura: "Factura sin guía", guia_factura: "Guía y factura", guia: "Solo guía (factura después)" };
const tieneGuia = (g) => /\d/.test(String(g || ""));
// Una venta puede llevar varias guías: "185, 186" (se guardan separadas por coma)
const guiasDe = (g) => (String(g || "").match(/\d+/g) || []).map((x) => x.replace(/^0+/, "") || "0");
const textoGuias = (lista) => [...new Set(lista)].join(", ");
const formaDe = (v) => v.forma_entrega || (tieneGuia(v.guia_despacho) ? "guia_factura" : "factura");

async function respaldos(ventas) {
  const ids = ventas.map((v) => v.id);
  if (!ids.length) return new Map();
  const [facturas, docs, ocs] = await Promise.all([
    Factura.findAll({ where: { venta_id: ids }, attributes: ["venta_id", "numero", "fecha", "tipo", "referencia", "notas"], raw: true }),
    DocumentoVenta.findAll({ where: { venta_id: ids, tipo: { [Op.in]: Object.keys(TIPOS_RESPALDO) } }, attributes: ["venta_id", "tipo", "folio"], raw: true }),
    OrdenCompra.findAll({ where: { venta_id: ids, estado: { [Op.ne]: "anulada" } }, attributes: ["venta_id", "estado"], raw: true }),
  ]);
  const out = new Map();
  for (const v of ventas) {
    if (v.estado === "anulada") { out.set(v.id, { checks: [], faltan: [], apagados: [], completada: false }); continue; }
    const forma = formaDe(v);
    // Facturas vigentes: sin las que anuló una nota de crédito que la reemplaza
    const reemplazadas = new Set(facturas.filter((f) => f.venta_id === v.id && f.tipo === "nota_credito" && !/rebaja/i.test(f.notas || "")).map((f) => norm(f.referencia)));
    const fs = facturas.filter((f) => f.venta_id === v.id && f.tipo !== "nota_credito" && !reemplazadas.has(norm(f.numero)));
    const ds = docs.filter((d) => d.venta_id === v.id);
    const os = ocs.filter((o) => o.venta_id === v.id);
    const salio = ["despachada", "entregada"].includes(v.etapa);
    const entregada = v.etapa === "entregada";
    const recibidas = os.filter((o) => o.estado === "recibida").length;
    const comprasOk = ["lista", "despachada", "entregada"].includes(v.etapa);
    const facturada = v.estado_factura === "facturada";
    const pagada = v.estado_pago === "pagada";
    const cedibles = new Set(ds.filter((d) => d.tipo === "cedible").map((d) => norm(d.folio)));
    const llevaGuia = forma !== "factura";
    const guias = guiasDe(v.guia_despacho);
    const guiasRec = new Set(ds.filter((d) => d.tipo === "guia_recepcion").map((d) => norm(d.folio)));
    const sinFolioRec = ds.some((d) => d.tipo === "guia_recepcion" && !d.folio);
    const guiasFalta = guias.filter((g) => !guiasRec.has(norm(g)) && !(sinFolioRec && guias.length === 1));
    const guiaOk = !llevaGuia || (guias.length > 0 && !guiasFalta.length);
    // Qué falta (solo cuando ya salió: recién ahí se tienen las copias firmadas)
    const sinCedible = salio && forma !== "guia" ? fs.filter((f) => !cedibles.has(norm(f.numero))).map((f) => f.numero) : [];
    const faltasTodas = [
      ...sinCedible.map((n) => `cedible ${n}`),
      ...(salio && llevaGuia ? guiasFalta.map((g) => `guía ${g}`) : []),
      ...(salio && llevaGuia && !tieneGuia(v.guia_despacho) ? ["N° de guía"] : []),
    ];
    // Avisos que gerencia quitó, o apagados porque la venta ya está pagada
    const quitados = new Map((v.avisos_quitados || []).map((a) => [a.clave, a]));
    const apagados = faltasTodas.filter((f) => quitados.has(f) || pagada).map((f) => ({ clave: f, ...(quitados.get(f) || { motivo: "venta pagada", por: "automático" }) }));
    const faltan = faltasTodas.filter((f) => !quitados.has(f) && !pagada);
    const checks = [
      { clave: "compras", ok: comprasOk, texto: comprasOk ? "Material comprado y recepcionado" : os.length ? `Compras recepcionadas ${recibidas} de ${os.length}` : "Material por comprar" },
      { clave: "salida", ok: salio, texto: salio ? `${v.modo_salida === "retiro" ? "Retiró" : "Despachada"}${tieneGuia(v.guia_despacho) ? ` (guía ${v.guia_despacho})` : ""}` : "Por salir" },
      { clave: "factura", ok: facturada, texto: fs.length ? `Factura${fs.length > 1 ? "s" : ""} ${fs.map((f) => f.numero).join(", ")}${facturada ? "" : " (parcial)"}` : "Sin factura" },
      ...(forma !== "guia" ? [{ clave: "cedible", ok: fs.length > 0 && !sinCedible.length && salio, texto: !fs.length ? "Cedible: falta la factura" : sinCedible.length ? `FALTA DOC CEDIBLE: factura ${sinCedible.join(", ")}` : salio ? "Cedible recepcionada" : "Cedible: al entregar" }] : []),
      ...(llevaGuia ? [{ clave: "guia", ok: guiaOk && tieneGuia(v.guia_despacho), texto: !tieneGuia(v.guia_despacho) ? (salio ? "FALTA N° DE GUÍA" : "Guía: al despachar") : guiaOk ? `Guía${guias.length > 1 ? "s" : ""} ${textoGuias(guias)} recepcionada${guias.length > 1 ? "s" : ""}` : `FALTA GUÍA RECEPCIONADA: ${guiasFalta.join(", ")}` }] : []),
      { clave: "entrega", ok: entregada, texto: entregada ? "Cliente recibió" : "Por entregar" },
      { clave: "pago", ok: pagada, texto: pagada ? "Pagada" : v.estado_pago === "parcial" ? "Pago parcial" : "Por cobrar" },
    ].map((c) => (c.texto.startsWith("FALTA") && (pagada || [...quitados.keys()].some((k) => c.texto.toLowerCase().includes(k.split(" ").pop()))) ? { ...c, apagado: true } : c));
    // Factura apta para factoring: cedible firmada, venta sin pagar
    const factoring = !pagada && fs.length && fs.every((f) => cedibles.has(norm(f.numero))) ? fs.map((f) => f.numero) : [];
    const completada = entregada && pagada && facturada;
    // Qué falta para quedar completada (entregada + facturada + pagada), desde que salió
    const saldo = Math.max(0, Math.round(Number(v.total) - Number(v.nc_total || 0) - Number(v.monto_pagado || 0)));
    const para_completar = salio && !completada ? [
      !entregada && "entrega",
      !facturada && "factura",
      !pagada && (Number(v.monto_pagado) > 0 ? `pago (saldo $${saldo.toLocaleString("es-CL")})` : "pago"),
    ].filter(Boolean) : [];
    // Revisión final de gerencia (desde que está completada)
    const gerencia = completada ? (v.cierre_gerencia ? { cerrada: true, ...v.cierre_gerencia } : { cerrada: false }) : null;
    out.set(v.id, { forma, forma_texto: FORMAS[forma], checks, faltan, apagados, completada, apta_factoring: factoring, para_completar, gerencia });
  }
  return out;
}

module.exports = { guiasDe, textoGuias, respaldos, TIPOS_RESPALDO, FORMAS, formaDe };
