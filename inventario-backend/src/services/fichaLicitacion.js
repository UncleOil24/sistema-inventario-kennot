// Ficha de licitación: une lo leído de las bases con lo que ya se trabajó, y enlaza los documentos de la empresa
const DocumentoEmpresa = require("../models/DocumentoEmpresa");

const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const palabras = (t) => norm(t).split(" ").filter((w) => w.length > 3 && !["anexo", "documento", "certificado", "copia", "empresa", "oferente", "simple", "segun", "formato"].includes(w));

// Une la lista nueva de documentos (de las bases) con la existente: conserva lo marcado listo y sus archivos
function unirDocumentos(existentes = [], nuevos = []) {
  const porNombre = new Map(existentes.map((d) => [norm(d.doc), d]));
  const salida = nuevos.map((n) => {
    const a = porNombre.get(norm(n.doc));
    if (a) porNombre.delete(norm(n.doc));
    return {
      doc: String(n.doc).slice(0, 200), tipo: n.tipo || a?.tipo || "administrativo", obligatorio: n.obligatorio !== false,
      inadmisible: !!n.inadmisible, puntaje: !!n.suma_puntaje, origen: n.desde_registro ? "registro" : (a?.origen || "subir"), anexo: !!n.anexo_para_rellenar,
      detalle: n.detalle || a?.detalle || null, listo: !!a?.listo, archivo: a?.archivo || null, nota: a?.nota || null,
    };
  });
  // Los que agregó una persona y no vienen en las bases se mantienen
  for (const a of porNombre.values()) salida.push(a);
  return salida;
}

// Marca listos los documentos que la empresa ya tiene guardados (patente, Ley Karin, integridad, vigencia…)
async function enlazarEmpresa(documentos, empresa) {
  if (!empresa) return documentos;
  const empresas = empresa === "ambas" ? ["kenott", "tactics"] : [empresa];
  const guardados = await DocumentoEmpresa.findAll({ where: { empresa: empresas }, attributes: ["id", "empresa", "nombre", "vence"], raw: true });
  const hoy = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" }); // fecha de Chile, no UTC
  return documentos.map((d) => {
    if (d.listo && d.archivo) return d;
    const pd = new Set(palabras(d.doc));
    const calzan = guardados.filter((g) => { const pg = palabras(g.nombre); return pg.length && pg.every((w) => pd.has(w)); })
      .filter((g) => !g.vence || g.vence >= hoy);
    // Con «ambas», tiene que estar en las dos empresas
    const cubre = empresas.every((e) => calzan.some((g) => g.empresa === e));
    if (!cubre) return d;
    return { ...d, listo: true, archivo: { tipo: "empresa", ids: calzan.map((g) => g.id), nombre: calzan[0].nombre } };
  });
}

// Documento que suma puntaje en la evaluación (ej. pacto de integridad): aunque sea opcional, se trata como pendiente urgente
const sumaPuntos = (d) => !!d.puntaje || /puntaje|puntos|punt[uú]a|evaluaci[oó]n/i.test(d.detalle || "") || /integridad/i.test(d.doc || "");
const faltaDoc = (d) => (d.obligatorio || sumaPuntos(d)) && d.origen !== "registro" && !d.listo;

// Datos de la empresa para rellenar anexos: lo escrito a mano en la ficha manda; lo vacío se completa con Configuración
const CAMPOS = ["razon_social", "rut", "giro", "direccion", "comuna", "telefono", "email", "representante", "rut_representante", "banco", "tipo_cuenta", "numero_cuenta"];
async function datosParaAnexos(empresa) {
  const Parametro = require("../models/Parametro");
  const { datosEmpresa } = require("./empresas");
  const { getParametros } = require("./parametros");
  const p = await Parametro.findByPk(`datos_empresa_${empresa}`);
  let guardado = {}; try { guardado = p ? JSON.parse(p.valor) : {}; } catch { guardado = {}; }
  const e = datosEmpresa(empresa, await getParametros());
  const base = { razon_social: e.nombre, rut: e.rut, giro: e.giro, direccion: e.direccion, comuna: e.direccion?.includes(",") ? e.direccion.split(",").pop().trim() : "", telefono: e.fono, email: e.email,
    representante: e.representante, banco: e.banco, tipo_cuenta: e.tipo_cuenta, numero_cuenta: e.numero_cuenta };
  const d = {}; for (const c of CAMPOS) d[c] = String(guardado[c] || base[c] || "").trim();
  return d;
}

// ¿Qué fila de documentos corresponde a este archivo? Por número de anexo ("Anexo 1", "ANEXO_N°2") o por palabras
const numAnexo = (t) => { const m = norm(t).match(/anexo\s*(?:n\s*|no\s*|nro\s*)?(\d{1,2})/); return m ? Number(m[1]) : null; };
function filaDeArchivo(documentos, nombreArchivo) {
  const n = numAnexo(String(nombreArchivo).replace(/[_-]+/g, " "));
  if (n != null) { const k = documentos.findIndex((d) => numAnexo(d.doc) === n); if (k >= 0) return k; }
  const pa = new Set(palabras(String(nombreArchivo).replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ")));
  let mejor = -1, puntos = 0;
  documentos.forEach((d, k) => { const c = palabras(d.doc).filter((w) => pa.has(w)).length; if (c > puntos) { puntos = c; mejor = k; } });
  return puntos >= 2 ? mejor : -1;
}

module.exports = { unirDocumentos, enlazarEmpresa, norm, sumaPuntos, faltaDoc, CAMPOS, datosParaAnexos, filaDeArchivo, numAnexo };
