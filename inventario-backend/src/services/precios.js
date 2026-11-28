// Reglas de precios (las mismas de la planilla LISTADO_CONSOLIDADO):
//  1. El precio de compra es siempre NETO (un precio web / con IVA se divide por 1,19).
//  2. Se toma el precio UNITARIO (si solo viene el total de la línea, se divide por la cantidad).
//  4. Gana el más barato. De cada proveedor vale su precio más reciente.
//  5. Opción 2 y 3 = segundo y tercer proveedor más baratos, nunca el mismo del principal.
//  6. Un precio CONFIRMADO solo lo reemplaza un precio nuevo más barato
//     ("MÁS BARATA que tu confirmado $X"). Si el nuevo es más caro, se mantiene y se avisa.
//  7. Si gana un precio web y hay cotización de proveedor más cara, se avisa en REVISAR.
const { Op } = require("sequelize");
const PrecioProveedor = require("../models/PrecioProveedor");
const Proveedor = require("../models/Proveedor");
const RegistroCambio = require("../models/RegistroCambio");
const { ErrorNegocio } = require("./erp");

const IVA = 1.19;
// Mercado Libre es un solo proveedor ("MERC. LIBRE", "MERCADO LIBRE (ATHE3198923)"…); el vendedor va como nota del precio
const ML = /^(MERC(ADO)?\.?\s*LIBRE|MERCADOLIBRE)\b/;
const vendedorML = (s) => { const t = String(s || "").trim().toUpperCase(); if (!ML.test(t)) return null; const m = t.match(/\(([^)]+)\)/) || t.replace(ML, "").match(/[-·:\s]+(.+)/); return m ? m[1].trim() : null; };
// Otros nombres de un mismo proveedor (al unir proveedores): FERRECOM → MADESUR. Se cargan al iniciar y al unir.
const ALIAS = new Map();
const normProv = (s) => { const t = String(s || "").trim().toUpperCase(); return ML.test(t) ? "MERCADO LIBRE" : ALIAS.get(t) || t; };
async function cargarAlias() {
  const P = require("../models/Proveedor");
  const filas = await P.findAll({ attributes: ["nombre", "alias"] }).catch(() => []);
  ALIAS.clear();
  for (const p of filas) for (const a of p.alias || []) { const k = String(a || "").trim().toUpperCase(); if (k && k !== p.nombre) ALIAS.set(k, String(p.nombre).toUpperCase()); }
  return ALIAS.size;
}
// Nombres de relleno que se escriben mientras no se sabe el proveedor: sirven en la línea, pero no son proveedores
// (no se guardan como proveedor, ni precios con ellos, ni se crean órdenes a ellos)
const GENERICOS_PROV = ["OTRO", "OTROS", "COTIZAR", "POR COTIZAR", "A COTIZAR", "VARIOS", "PENDIENTE", "POR DEFINIR", "SIN PROVEEDOR", "SIN IDENTIFICAR", "SISTEMA", "?", "-", "X"];
const esGenerico = (s) => GENERICOS_PROV.includes(normProv(s).replace(/\.$/, ""));
const pesos = (n) => `$${Math.round(Number(n)).toLocaleString("es-CL")}`;

// Convierte lo que se ingresó al precio neto unitario (reglas 1 y 2)
const precioNetoUnitario = ({ precio, total_linea, cantidad, con_iva }) => {
  let p = Number(precio);
  if (!(p > 0) && Number(total_linea) > 0 && Number(cantidad) > 0) p = Number(total_linea) / Number(cantidad);
  if (!(p > 0)) throw new ErrorNegocio("Indica un precio unitario (o el total de la línea y la cantidad)");
  if (con_iva) p /= IVA;
  return Math.round(p);
};

// El precio más reciente de cada proveedor (sin descartados), ordenado del más barato al más caro
const vigentesPorProveedor = (precios) => {
  const porProv = new Map();
  // Más reciente primero; si el mismo proveedor tiene dos precios el mismo día, vale el más barato
  const orden = [...precios].sort((a, b) =>
    String(b.fecha).localeCompare(String(a.fecha)) || Number(a.precio) - Number(b.precio) || b.id - a.id);
  for (const p of orden) {
    if (p.descartado) continue;
    const k = normProv(p.proveedor);
    if (!porProv.has(k)) porProv.set(k, p);
  }
  return [...porProv.values()].sort((a, b) => Number(a.precio) - Number(b.precio) || String(b.fecha).localeCompare(String(a.fecha)));
};

// Precio con respaldo: tiene N° de cotización o factura (no "PLANILLA" ni "SISTEMA (precio manual)")
const conDocumento = (p) => { const d = String(p.documento || "").trim(); return !!d && !/^PLANILLA$/i.test(d) && !/^SISTEMA\b/i.test(d); };

const registrar = (datos, t) => RegistroCambio.create(datos, { transaction: t });

// Recalcula precio vigente, opciones 2/3 y avisos de un producto.
// Devuelve los cambios aplicados.
const REFERENCIA = ["oc_cliente", "factura_sin_proveedor"];
const ETIQUETA_REF = { oc_cliente: "OC CLIENTE", factura_sin_proveedor: "FACTURA SIN PROVEEDOR" };
// Cálculo puro (sin base de datos): qué precio, proveedor, opciones y avisos le tocan a un producto
// con su historial. Lo usan el recálculo normal y la vista previa de la importación (mismas reglas).
const calcularPrecio = (producto, precios, excluidos = new Set()) => {
  const todos = vigentesPorProveedor(precios.filter((p) => !excluidos.has(normProv(p.proveedor))));
  // M8: precios de referencia (OC de cliente, factura sin proveedor) solo valen si no hay ninguna cotización real
  const reales = todos.filter((p) => !REFERENCIA.includes(p.origen));
  // Regla de gerencia (25-nov-2026): manda el precio con respaldo (cotización de proveedor o factura de compra).
  // Los precios sin documento (planilla, carga manual) quedan como referencia: valen solo si no hay ninguno con documento,
  // y siguen como opción 2/3 para consultar.
  const conDoc = reales.filter(conDocumento);
  const sinDoc = reales.filter((p) => !conDocumento(p));
  const vigentes = conDoc.length ? [...conDoc, ...sinDoc] : reales.length ? reales : todos;
  if (vigentes.length === 0) return null; // sin historial: no se toca lo que tenga

  const avisos = [];
  let principal; // { proveedor, precio, fecha }
  let confirmado = producto.confirmado;
  const compraActual = Number(producto.precio_compra) || 0;

  if (producto.confirmado && compraActual > 0) {
    // Solo cuentan los precios cargados después de confirmar
    const desde = producto.fecha_confirmado ? new Date(producto.fecha_confirmado) : new Date(0);
    const nuevos = vigentes.filter((p) => new Date(p.createdAt) > desde);
    const masBarato = nuevos.find((p) => Number(p.precio) < compraActual);
    if (masBarato) {
      principal = masBarato;
      confirmado = false;
      avisos.push(`MÁS BARATA que tu confirmado ${pesos(compraActual)} (${producto.proveedor || "sin proveedor"})`);
    } else {
      principal = { proveedor: producto.proveedor, precio: compraActual, fecha: producto.fecha_precio, origen: null };
      const caros = nuevos.filter((p) => normProv(p.proveedor) !== normProv(producto.proveedor) || Number(p.precio) !== compraActual);
      caros.forEach((p) => avisos.push(`COT. ${p.proveedor} ${pesos(p.precio)} más cara que tu confirmado - se mantiene`));
    }
  } else {
    principal = vigentes[0];
  }

  // Regla 7: gana un precio web y existe cotización de proveedor más cara
  if (principal.origen === "web") {
    const cot = vigentes.find((p) => p.origen !== "web" && Number(p.precio) > Number(principal.precio));
    if (cot) avisos.push(`WEB ${principal.proveedor} | COT. ${cot.proveedor} ${pesos(cot.precio)} más cara - revisar`);
  }

  const otros = vigentes.filter((p) => normProv(p.proveedor) !== normProv(principal.proveedor));
  const [op2, op3] = otros;
  const cambios = {
    precio_compra: Number(principal.precio),
    proveedor: principal.proveedor,
    fecha_precio: principal.fecha,
    opcion2_proveedor: op2?.proveedor || null,
    opcion2_precio: op2 ? Number(op2.precio) : null,
    opcion2_fecha: op2?.fecha || null,
    opcion3_proveedor: op3?.proveedor || null,
    opcion3_precio: op3 ? Number(op3.precio) : null,
    opcion3_fecha: op3?.fecha || null,
    confirmado,
  };
  if (REFERENCIA.includes(principal.origen)) avisos.push(`REF. ${ETIQUETA_REF[principal.origen]} - pendiente cotizar con proveedor`);
  // Los avisos nuevos reemplazan a los anteriores; un confirmado sin avisos queda limpio
  if (avisos.length) cambios.revisar = avisos.join(" | ");
  else if (confirmado) cambios.revisar = null;
  else if (principal.origen === "web") cambios.revisar = `WEB ${principal.proveedor}`;
  else cambios.revisar = principal.proveedor ? `${principal.proveedor}` : null;
  return cambios;
};

const recalcular = async (producto, { t, usuario, motivo } = {}) => {
  const precios = await PrecioProveedor.findAll({ where: { producto_id: producto.id }, transaction: t });
  // M7: los proveedores excluidos quedan como historial, pero no compiten
  const excluidos = new Set((await Proveedor.findAll({ where: { excluido: true }, attributes: ["nombre"], transaction: t })).map((p) => normProv(p.nombre)));
  const cambios = calcularPrecio(producto, precios, excluidos);
  if (!cambios) return {};
  let contacto = producto.contacto;
  if (normProv(cambios.proveedor) !== normProv(producto.proveedor)) {
    const prov = await Proveedor.findOne({ where: { nombre: { [Op.iLike]: String(cambios.proveedor).trim() } }, transaction: t });
    contacto = prov ? (prov.contacto || prov.telefono || prov.email || null) : null;
  }
  cambios.contacto = contacto;

  for (const campo of ["precio_compra", "proveedor"]) {
    const antes = producto[campo];
    if (String(Number(antes) || antes || "") !== String(Number(cambios[campo]) || cambios[campo] || "")) {
      await registrar({ usuario, tabla: "productos", registro_id: producto.id, campo, antes: antes == null ? null : String(antes), despues: String(cambios[campo]), motivo: motivo || "Recálculo de precios" }, t);
    }
  }
  await producto.update(cambios, { transaction: t });
  return cambios;
};

// Origen web si el proveedor está marcado como tienda web
const origenDe = async (nombreProveedor, t) => {
  const prov = await Proveedor.findOne({ where: { nombre: { [Op.iLike]: String(nombreProveedor).trim() } }, transaction: t });
  return prov?.tipo === "web" ? "web" : "proveedor";
};

// Qué cuenta como aviso real en REVISAR (el resto del texto es solo el origen del precio, ej. "WEB SODIMAC")
const SQL_AVISO = `(NOT confirmado AND precio_compra > 0 AND revisar ~* '(revis|verific|m[aá]s barat|m[aá]s car|antes \\$|pendiente)')`;

module.exports = { cargarAlias, conDocumento, vendedorML, GENERICOS_PROV, esGenerico, REFERENCIA, SQL_AVISO, recalcular, calcularPrecio, precioNetoUnitario, vigentesPorProveedor, normProv, origenDe, registrar, IVA };
