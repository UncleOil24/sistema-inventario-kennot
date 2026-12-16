// Ficha de licitación · anexos y documentos de la oferta
//  - rellenarAnexo: completa el anexo del organismo (Word o Excel) con los datos de la empresa y de la cotización,
//    en el mismo formato. Lo que no sabe lo deja marcado en amarillo ("[COMPLETAR: …]"): no inventa. No firma.
//  - revisarDocumentos: lee los documentos que se van a subir y dice a qué fila corresponden, si son lo que dicen
//    ser, si están a nombre de la empresa que postula y si están vigentes.
const ExcelJS = require("exceljs");
const JSZip = require("jszip");
const sequelize = require("../../config/database");
const { ErrorNegocio } = require("./erp");
const ia = require("./ia");
const { datosParaAnexos } = require("./fichaLicitacion");

const NOMBRE_EMPRESA = { kenott: "Kenott", tactics: "Tactics" };
const ext = (n) => String(n || "").toLowerCase().split(".").pop();
const hoyChile = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });

// Cotización con que se postula a este proceso (la marcada como postulada; si no, la última de esa empresa)
async function cotizacionDe(l, empresa) {
  const [filas] = await sequelize.query(`SELECT id, numero, empresa, estado, items, subtotal, iva, total, plazo_entrega, validez_dias FROM cotizaciones
    WHERE UPPER(id_solicitud) = :codigo AND empresa = :empresa AND estado NOT IN ('rechazada','vencida') ORDER BY (id = :post) DESC, (estado = 'borrador') ASC, id DESC LIMIT 1`,
  { replacements: { codigo: l.codigo.toUpperCase(), empresa, post: l.postulada_cotizacion_id || 0 } });
  return filas[0] || null;
}

function contexto(l, empresa, datos, cot) {
  const lineas = (cot?.items || []).map((i, k) => ({ n: k + 1, producto: i.nombre, como_lo_pidio_el_cliente: i.descripcion_cliente || null, unidad: i.unidad, cantidad: Number(i.cantidad) || 0,
    precio_unitario_neto: Math.round(Number(i.precio) || 0), total_neto: Math.round((Number(i.precio) || 0) * (Number(i.cantidad) || 0)) }));
  return {
    hoy: hoyChile(),
    licitacion: { codigo: l.codigo, nombre: l.nombre, organismo: l.organismo, lugar_entrega: l.lugar_entrega || null },
    empresa: { nombre_corto: NOMBRE_EMPRESA[empresa], ...datos },
    cotizacion: cot ? { numero: cot.numero, plazo_entrega: cot.plazo_entrega || null, validez_dias: cot.validez_dias || null,
      neto: Math.round(Number(cot.subtotal) || 0), iva: Math.round(Number(cot.iva) || 0), total_con_iva: Math.round(Number(cot.total) || 0), lineas } : null,
  };
}

const REGLAS = `Reglas:
- Usa SOLO los datos entregados (empresa, cotización, licitación). No inventes nada.
- Si un campo pide algo que no está en los datos (ej. timbre, experiencia, marca no informada), NO lo llenes: agrégalo a "faltantes" con qué falta.
- La firma: indica en "firma" el lugar donde va la firma del representante legal (la celda o el párrafo del espacio de firma, normalmente sobre o junto a "Firma" o "Firma representante legal"). No escribas texto ahí. Si el nombre y RUT del representante van bajo la firma, complétalos.
- Precios: usa los de la cotización. Si el anexo pide valor neto, usa precio_unitario_neto/total_neto; si pide con IVA, calcula ×1,19 y redondea a pesos.
- Si el anexo trae productos ya escritos, empareja cada fila con la línea de la cotización que corresponde (por descripción); si alguna no calza, ponla en faltantes.
- Fechas en formato dd-mm-aaaa. RUT tal como viene.`;

// --- Excel ---------------------------------------------------------------------------------------
const HERR_XLSX = {
  name: "rellenar_planilla",
  description: "Indica qué celdas del anexo (Excel) completar y con qué valor",
  input_schema: { type: "object", properties: {
    celdas: { type: "array", items: { type: "object", properties: { hoja: { type: "string" }, celda: { type: "string", description: "Ej. C7" }, valor: { type: ["string", "number"] } }, required: ["hoja", "celda", "valor"] } },
    faltantes: { type: "array", items: { type: "object", properties: { hoja: { type: "string" }, celda: { type: ["string", "null"] }, que: { type: "string" } }, required: ["que"] } },
    firma: { type: ["object", "null"], description: "Celda donde va la firma del representante (vacía)", properties: { hoja: { type: "string" }, celda: { type: "string" } } },
  }, required: ["celdas", "faltantes"] },
};
const textoCelda = (v) => {
  if (v == null) return "";
  if (typeof v === "object") v = v.result ?? v.text ?? (v.richText ? v.richText.map((r) => r.text).join("") : "");
  if (v instanceof Date) v = v.toISOString().slice(0, 10);
  return String(v).replace(/\s+/g, " ").trim();
};
async function rellenarExcel(buffer, ctx) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const partes = [];
  wb.eachSheet((ws) => {
    if (ws.state && ws.state !== "visible") return;
    partes.push(`### Hoja «${ws.name}»`);
    const maxF = Math.min(ws.actualRowCount || ws.rowCount, 250), maxC = Math.min(ws.actualColumnCount || ws.columnCount, 26);
    for (let f = 1; f <= maxF; f++) {
      const celdas = [];
      for (let c = 1; c <= maxC; c++) {
        const cel = ws.getRow(f).getCell(c);
        if (cel.isMerged && cel.master !== cel) continue;
        const t = textoCelda(cel.value);
        celdas.push(`${cel.address}=${cel.formula ? "(fórmula)" : t ? JSON.stringify(t.slice(0, 120)) : "·"}`);
      }
      if (celdas.some((x) => !x.endsWith("=·"))) partes.push(celdas.join(" "));
    }
  });
  const { datos, uso } = await llamarIA({
    system: `Completas anexos de licitaciones públicas chilenas (Excel) para la empresa que postula.\nLa planilla viene como celdas "DIRECCIÓN=valor"; "·" es una celda vacía y "(fórmula)" una fórmula que NO se toca. Completa las celdas vacías que corresponden a cada rótulo (normalmente a la derecha o debajo).\n${REGLAS}`,
    contenido: [{ type: "text", text: `DATOS:\n${JSON.stringify(ctx, null, 1)}\n\nPLANILLA:\n${partes.join("\n")}` }],
    herramienta: HERR_XLSX,
  });
  let n = 0;
  for (const x of datos.celdas || []) {
    const ws = wb.getWorksheet(x.hoja); if (!ws) continue;
    const cel = ws.getCell(x.celda);
    if (cel.formula) continue;
    cel.value = typeof x.valor === "number" ? x.valor : String(x.valor);
    n++;
  }
  const seFirma = (x) => ctx.firma && datos.firma?.celda && /firma/i.test(x.que); // la firma la pone el sistema
  for (const x of datos.faltantes || []) {
    if (seFirma(x)) continue;
    const ws = wb.getWorksheet(x.hoja); if (!ws || !x.celda) continue;
    const cel = ws.getCell(x.celda);
    if (cel.formula) continue;
    if (!textoCelda(cel.value)) cel.value = `[COMPLETAR: ${x.que}]`;
    cel.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF200" } };
  }
  let firmado = false;
  if (ctx.firma && datos.firma?.celda) {
    const ws = wb.getWorksheet(datos.firma.hoja) || wb.worksheets[0];
    const cel = ws?.getCell(datos.firma.celda);
    if (cel && !cel.formula) {
      if (/^\[COMPLETAR/i.test(textoCelda(cel.value))) cel.value = null;
      const id = wb.addImage({ buffer: ctx.firma.buffer, extension: "png" });
      const alto = Math.round(150 * ctx.firma.alto / ctx.firma.ancho);
      cel.fill = undefined;
      const fila = ws.getRow(Number(cel.row));
      if (!fila.height || fila.height < alto * 0.75 + 4) fila.height = alto * 0.75 + 4; // la fila crece para que la firma no tape lo de abajo
      ws.addImage(id, { tl: { col: Number(cel.col) - 1 + 0.1, row: Number(cel.row) - 1 + 0.05 }, ext: { width: 150, height: alto }, editAs: "oneCell" });
      firmado = true;
    }
  }
  return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), rellenados: n, faltantes: (datos.faltantes || []).map((f) => f.que), firmado, uso };
}

// --- Word ----------------------------------------------------------------------------------------
const HERR_DOCX = {
  name: "rellenar_documento",
  description: "Indica qué párrafos del anexo (Word) completar y con qué texto",
  input_schema: { type: "object", properties: {
    parrafos: { type: "array", items: { type: "object", properties: { n: { type: "integer" }, texto: { type: "string", description: "Texto COMPLETO que debe quedar en ese párrafo (incluye el rótulo si el párrafo lo tenía, ej. 'RUT: 76.123.456-7')" } }, required: ["n", "texto"] } },
    faltantes: { type: "array", items: { type: "object", properties: { n: { type: ["integer", "null"] }, que: { type: "string" } }, required: ["que"] } },
    firma: { type: ["object", "null"], description: "Párrafo donde va la firma del representante (el espacio sobre la línea o el rótulo 'Firma')", properties: { n: { type: "integer" } } },
  }, required: ["parrafos", "faltantes"] },
};
const escXml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const textoParrafo = (xml) => [...xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]).join("").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
function ponerTexto(pXml, texto) {
  const run = `<w:r><w:t xml:space="preserve">${escXml(texto)}</w:t></w:r>`;
  if (/^<w:p\b[^>]*\/>$/.test(pXml)) return pXml.replace(/\/>$/, `>${run}</w:p>`);
  let primero = true;
  const conTextos = pXml.replace(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>/g, () => { if (primero) { primero = false; return `<w:t xml:space="preserve">${escXml(texto)}</w:t>`; } return "<w:t></w:t>"; });
  return primero ? pXml.replace(/<\/w:p>$/, `${run}</w:p>`) : conTextos;
}
const marcar = (pXml, texto) => {
  const run = `<w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t xml:space="preserve"> [COMPLETAR: ${escXml(texto)}]</w:t></w:r>`;
  return /^<w:p\b[^>]*\/>$/.test(pXml) ? pXml.replace(/\/>$/, `>${run}</w:p>`) : pXml.replace(/<\/w:p>$/, `${run}</w:p>`);
};
async function rellenarWord(buffer, ctx) {
  const zip = await JSZip.loadAsync(buffer);
  const f = zip.file("word/document.xml");
  if (!f) throw new ErrorNegocio("El Word no se pudo leer (¿está dañado?)");
  let xml = await f.async("string");
  const re = /<w:p\b[^>]*\/>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  const parrafos = [...xml.matchAll(re)].map((m) => ({ xml: m[0], i: m.index }));
  const enTabla = (i) => xml.lastIndexOf("<w:tc", i) > xml.lastIndexOf("</w:tc>", i);
  const lineas = parrafos.slice(0, 500).map((p, n) => `${n}${enTabla(p.i) ? " [celda]" : ""}: ${textoParrafo(p.xml).slice(0, 200) || "(vacío)"}`);
  const { datos, uso } = await llamarIA({
    system: `Completas anexos de licitaciones públicas chilenas (Word) para la empresa que postula.\nEl documento viene como párrafos numerados; "[celda]" indica que el párrafo está dentro de una tabla (la celda vacía a continuación de un rótulo es donde va el dato). Devuelve el texto completo que debe quedar en cada párrafo a completar. Si el rótulo y el espacio están en el mismo párrafo (ej. "RUT: ______"), reemplaza las rayas por el dato.\n${REGLAS}`,
    contenido: [{ type: "text", text: `DATOS:\n${JSON.stringify(ctx, null, 1)}\n\nDOCUMENTO:\n${lineas.join("\n")}` }],
    herramienta: HERR_DOCX,
  });
  const cambios = new Map();
  for (const x of datos.parrafos || []) if (parrafos[x.n]) cambios.set(x.n, ponerTexto(parrafos[x.n].xml, x.texto));
  for (const x of datos.faltantes || []) {
    if (ctx.firma && datos.firma?.n != null && /firma/i.test(x.que)) continue; // la firma la pone el sistema
    if (x.n != null && parrafos[x.n]) cambios.set(x.n, marcar(cambios.get(x.n) || parrafos[x.n].xml, x.que));
  }
  let firmado = false;
  if (ctx.firma && datos.firma?.n != null && parrafos[datos.firma.n]) {
    const rid = await agregarImagenWord(zip, ctx.firma.buffer);
    const cx = 1600000, cy = Math.round(cx * ctx.firma.alto / ctx.firma.ancho); // ~4,4 cm de ancho
    const dibujo = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="9901" name="Firma"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="firma.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    const n = datos.firma.n, base = cambios.get(n) || parrafos[n].xml;
    // La imagen va al comienzo del párrafo (sobre la línea o antes del rótulo "Firma")
    const conFirma = /^<w:p\b[^>]*\/>$/.test(base) ? base.replace(/\/>$/, `>${dibujo}</w:p>`)
      : base.replace(/^(<w:p\b[^>]*>(?:<w:pPr>[\s\S]*?<\/w:pPr>)?)/, `$1${dibujo}`);
    cambios.set(n, conFirma);
    firmado = true;
  }
  // Se reemplaza de atrás hacia adelante para no mover las posiciones
  for (const n of [...cambios.keys()].sort((a, b) => b - a)) {
    const p = parrafos[n];
    xml = xml.slice(0, p.i) + cambios.get(n) + xml.slice(p.i + p.xml.length);
  }
  zip.file("word/document.xml", xml);
  return { buffer: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), rellenados: (datos.parrafos || []).length, faltantes: (datos.faltantes || []).map((x) => x.que), firmado, uso };
}
// Agrega la imagen al .docx (media + relación + tipo png) y devuelve el id de relación
async function agregarImagenWord(zip, png) {
  zip.file("word/media/firma_representante.png", png);
  const relPath = "word/_rels/document.xml.rels";
  let rels = zip.file(relPath) ? await zip.file(relPath).async("string")
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const rid = "rIdFirma9901";
  if (!rels.includes(rid)) rels = rels.replace("</Relationships>", `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/firma_representante.png"/></Relationships>`);
  zip.file(relPath, rels);
  let tipos = await zip.file("[Content_Types].xml").async("string");
  if (!/Extension="png"/i.test(tipos)) tipos = tipos.replace("</Types>", '<Default Extension="png" ContentType="image/png"/></Types>');
  zip.file("[Content_Types].xml", tipos);
  return rid;
}

let llamarIA = null; // se fija abajo (llamar de ia.js con auditoría)
async function rellenarAnexo({ archivo, l, empresa, usuario, firmar = true }) {
  const e = ext(archivo.nombre_archivo);
  if (e === "pdf") throw new ErrorNegocio("Este anexo viene en PDF: el sistema no puede escribir en él. Descárgalo y complétalo a mano con los datos de la empresa (están más abajo en la ficha)");
  if (!["xlsx", "xlsm", "docx"].includes(e)) throw new ErrorNegocio("Solo se pueden rellenar anexos en Word (.docx) o Excel (.xlsx)");
  const datos = await datosParaAnexos(empresa);
  const cot = await cotizacionDe(l, empresa);
  const ctx = contexto(l, empresa, datos, cot);
  // Firma del representante legal (la misma imagen de las cotizaciones), salvo que las bases pidan firma electrónica avanzada
  const pideAvanzada = /firma electr[oó]nica avanzada/i.test(JSON.stringify([l.analisis?.alertas, (l.documentos || []).map((d) => d.detalle)]));
  if (firmar && !pideAvanzada) {
    const { datosEmpresa } = require("./empresas");
    const emp = datosEmpresa(empresa, await require("./parametros").getParametros());
    const fs = require("fs");
    if (fs.existsSync(emp.firma)) {
      const buffer = fs.readFileSync(emp.firma);
      ctx.firma = { buffer, ancho: buffer.readUInt32BE(16), alto: buffer.readUInt32BE(20) };
    }
  }
  const r = e === "docx" ? await rellenarWord(archivo.datos, ctx) : await rellenarExcel(archivo.datos, ctx);
  r.pide_avanzada = pideAvanzada;
  // Si se firmó, la firma ya no es un faltante
  if (r.firmado) r.faltantes = r.faltantes.filter((f) => !/firma/i.test(f));
  await ia.auditar?.({ tipo: "rellenar_anexo", archivo: `${l.codigo} · ${archivo.nombre_archivo}`.slice(0, 250), usuario, modelo: ia.MODELO(), entrada_tokens: r.uso.input_tokens, salida_tokens: r.uso.output_tokens, respuesta: { rellenados: r.rellenados, faltantes: r.faltantes, firmado: r.firmado } });
  const sinVacios = Object.entries(datos).filter(([, v]) => !v).map(([k]) => k);
  return { ...r, cotizacion: cot ? cot.numero : null, datos_vacios: sinVacios };
}

// --- Revisión de documentos ------------------------------------------------------------------------
const HERR_REVISAR = {
  name: "revisar_documentos",
  description: "Para cada archivo: a qué documento de la lista corresponde y si está correcto para postular",
  input_schema: { type: "object", properties: { resultados: { type: "array", items: { type: "object", properties: {
    archivo: { type: "integer", description: "Número del archivo (0, 1, 2…)" },
    fila: { type: ["integer", "null"], description: "Número de la fila de la lista de documentos a la que corresponde, o null si no corresponde a ninguna" },
    que_es: { type: "string", description: "Qué documento es en realidad, en pocas palabras" },
    a_nombre_de: { type: ["string", "null"], description: "Razón social y/o RUT que aparece en el documento" },
    empresa_correcta: { type: ["boolean", "null"], description: "true si está a nombre de la empresa que postula; null si no aplica (ej. formulario en blanco)" },
    vence: { type: ["string", "null"], description: "Fecha de vencimiento o fin de vigencia AAAA-MM-DD (ej. patente: fin del semestre pagado)" },
    estado: { type: "string", enum: ["ok", "revisar"] },
    motivo: { type: "string", description: "Si es 'revisar', qué hay que corregir; si es 'ok', confirmación breve" },
  }, required: ["archivo", "que_es", "estado", "motivo"] } } }, required: ["resultados"] },
};
async function revisarDocumentos({ archivos, documentos, empresa, usuario, codigo }) {
  const datos = empresa ? await datosParaAnexos(empresa) : {};
  const contenido = [{ type: "text", text: `Hoy es ${hoyChile()}. Empresa que postula: ${NOMBRE_EMPRESA[empresa] || "sin elegir"} (razón social: ${datos.razon_social || "?"}, RUT: ${datos.rut || "?"}).\n\nLISTA DE DOCUMENTOS QUE PIDEN LAS BASES:\n${documentos.map((d, k) => `${k}: ${d.doc}${d.detalle ? ` — ${d.detalle}` : ""}`).join("\n")}` }];
  for (const [k, a] of archivos.slice(0, 8).entries()) {
    contenido.push({ type: "text", text: `\n=== ARCHIVO ${k}: ${a.originalname} ===` });
    try { contenido.push(...(await ia.contenidoArchivo(a))); } catch (e) { contenido.push({ type: "text", text: `(no se pudo leer: ${e.message})` }); }
  }
  const { datos: r, uso } = await llamarIA({
    system: `Revisas los documentos que una empresa va a adjuntar a una oferta en Mercado Público (Chile). Para cada archivo dices a qué fila de la lista corresponde y si está correcto.
Marca "revisar" cuando: el archivo no es el documento que corresponde a esa fila (ej. un anexo económico subido como patente), está a nombre de otra empresa o RUT, está vencido o vence antes del cierre, está en blanco cuando debería venir completo, o le falta la firma cuando la pide.
Patente municipal: vigente si el semestre pagado cubre la fecha de hoy. Sé breve y concreto en el motivo.`,
    contenido, herramienta: HERR_REVISAR,
  });
  await ia.auditar?.({ tipo: "revisar_documentos_oferta", archivo: `${codigo} · ${archivos.map((a) => a.originalname).join(", ")}`.slice(0, 250), usuario, modelo: ia.MODELO(), entrada_tokens: uso.input_tokens, salida_tokens: uso.output_tokens, respuesta: r });
  return (r.resultados || []).filter((x) => archivos[x.archivo]);
}

llamarIA = (op) => ia.llamar(op);
module.exports = { rellenarAnexo, revisarDocumentos, cotizacionDe };
