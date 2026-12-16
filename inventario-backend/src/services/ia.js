// Lectura y calce con Claude (API de Anthropic).
// Claude solo LEE documentos y PROPONE el producto del catálogo para cada línea.
// Los precios los pone siempre el sistema, y una persona revisa antes de emitir o cambiar un precio.
const ExcelJS = require("exceljs");
const { ErrorNegocio } = require("./erp");
const AuditoriaIA = require("../models/AuditoriaIA");

const MODELO = () => process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
let clienteIA = null;

// Permite inyectar un cliente falso en pruebas
const setClienteIA = (c) => { clienteIA = c; };
const iaConfigurada = () => !!(clienteIA || process.env.ANTHROPIC_API_KEY);
const getCliente = () => {
  if (clienteIA) return clienteIA;
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new ErrorNegocio("Falta configurar ANTHROPIC_API_KEY en el servidor (Render > Environment)", 503);
  }
  const Anthropic = require("@anthropic-ai/sdk").default;
  clienteIA = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return clienteIA;
};

// --- Archivo -> contenido para Claude --------------------------------------------
const extension = (nombre) => String(nombre || "").toLowerCase().split(".").pop();
const IMAGENES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

async function excelATexto(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const partes = [];
  let filas = 0;
  wb.eachSheet((ws) => {
    if (ws.state && ws.state !== "visible") return;
    partes.push(`### Hoja: ${ws.name}`);
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (filas >= 1500) return;
      const celdas = (row.values || []).slice(1).map((v) => {
        if (v && typeof v === "object") v = v.result ?? v.text ?? (v.richText ? v.richText.map((r) => r.text).join("") : "");
        if (v instanceof Date) v = v.toISOString().slice(0, 10);
        return String(v ?? "").replace(/\s+/g, " ").trim();
      });
      if (celdas.some(Boolean)) { partes.push(celdas.join(" | ")); filas++; }
    });
  });
  return partes.join("\n");
}

// Devuelve los bloques de contenido (texto, PDF o imagen) para el mensaje
async function contenidoArchivo(file) {
  if (!file?.buffer?.length) throw new ErrorNegocio("Adjunta un archivo");
  const ext = extension(file.originalname);
  const mime = file.mimetype || "";
  if (ext === "pdf" || mime === "application/pdf") {
    return [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: file.buffer.toString("base64") } }];
  }
  if (IMAGENES[ext] || mime.startsWith("image/")) {
    const media = IMAGENES[ext] || mime;
    if (!Object.values(IMAGENES).includes(media)) throw new ErrorNegocio("Formato de imagen no soportado (usa JPG o PNG)");
    return [{ type: "image", source: { type: "base64", media_type: media, data: file.buffer.toString("base64") } }];
  }
  if (ext === "xlsx" || ext === "xlsm") return [{ type: "text", text: `Contenido de la planilla:\n${await excelATexto(file.buffer)}` }];
  if (ext === "docx") {
    const mammoth = require("mammoth");
    const { value } = await mammoth.extractRawText({ buffer: file.buffer });
    return [{ type: "text", text: `Contenido del documento Word:\n${value}` }];
  }
  if (["csv", "txt", "tsv"].includes(ext)) return [{ type: "text", text: `Contenido del archivo:\n${file.buffer.toString("utf8")}` }];
  if (ext === "xls" || ext === "doc") throw new ErrorNegocio("Guarda el archivo en formato nuevo (.xlsx o .docx) y vuelve a subirlo");
  throw new ErrorNegocio("Formato no soportado. Sube Excel, PDF, Word, CSV o una foto");
}

// Llama a Claude pidiéndole responder con la herramienta (JSON con formato fijo).
// No se fuerza con tool_choice: algunos modelos no lo aceptan. Si responde en texto, se busca el JSON
// en la respuesta, y si no aparece se reintenta una vez recordándole usar la herramienta.
const extraerJson = (texto) => {
  const t = String(texto || "");
  const bloque = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidato = bloque ? bloque[1] : t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1);
  try { return candidato ? JSON.parse(candidato) : null; } catch { return null; }
};

async function llamar({ system, contenido, herramienta, maxTokens = 8000 }) {
  const cliente = getCliente();
  const instruccion = `\n\nResponde SIEMPRE llamando a la herramienta "${herramienta.name}" con todos los datos. No escribas texto aparte.`;
  let uso = { input_tokens: 0, output_tokens: 0 };
  let mensajes = [{ role: "user", content: contenido }];
  for (let intento = 0; intento < 2; intento++) {
    let r;
    try {
      r = await cliente.messages.create({
        model: MODELO(),
        max_tokens: maxTokens,
        system: system + instruccion,
        tools: [herramienta],
        messages: mensajes,
      });
    } catch (e) {
      throw traducirError(e);
    }
    uso = { input_tokens: uso.input_tokens + (r.usage?.input_tokens || 0), output_tokens: uso.output_tokens + (r.usage?.output_tokens || 0) };
    const bloque = (r.content || []).find((b) => b.type === "tool_use" && b.name === herramienta.name);
    if (bloque) return { datos: bloque.input, uso, truncado: r.stop_reason === "max_tokens" };
    const texto = (r.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
    const json = extraerJson(texto);
    if (json && typeof json === "object") return { datos: json, uso, truncado: r.stop_reason === "max_tokens" };
    // Reintento: se le muestra lo que respondió y se le pide usar la herramienta
    mensajes = [
      { role: "user", content: contenido },
      { role: "assistant", content: r.content && r.content.length ? r.content : [{ type: "text", text: "(sin respuesta)" }] },
      { role: "user", content: [{ type: "text", text: `Usa la herramienta "${herramienta.name}" para entregar el resultado.` }] },
    ];
  }
  throw new ErrorNegocio("Claude no devolvió una respuesta válida. Intenta de nuevo.", 502);
}

// Errores de la API de Anthropic -> mensaje claro en español (el detalle original va al log de Render)
function traducirError(e) {
  const status = e?.status;
  const msg = String(e?.error?.error?.message || e?.message || "");
  console.error("Claude API:", status, msg);
  const t = msg.toLowerCase();
  let texto;
  if (t.includes("credit balance") || t.includes("billing")) texto = "La cuenta de la API no tiene saldo: carga créditos en console.anthropic.com (Billing)";
  else if (status === 401 || t.includes("api key") || t.includes("authentication")) texto = "La clave de la API no es válida o fue borrada: revisa ANTHROPIC_API_KEY en Render";
  else if (status === 403) texto = "La clave de la API no tiene permiso para este modelo o esta acción";
  else if (t.includes("model")) texto = `El modelo configurado (${MODELO()}) no está disponible para esta cuenta. Cambia ANTHROPIC_MODEL en Render o avísale al encargado`;
  else if (status === 413 || t.includes("too large") || t.includes("too long") || t.includes("prompt is too long")) texto = "El archivo es demasiado grande para leerlo de una vez: divídelo en partes";
  else if (t.includes("image") && (t.includes("dimension") || t.includes("size"))) texto = "La foto es demasiado grande: reduce su tamaño o recórtala";
  else if (t.includes("pdf") || t.includes("document")) texto = "No se pudo leer el PDF (puede estar protegido o dañado). Prueba con una foto o exportándolo de nuevo";
  else if (status === 429) texto = "Se alcanzó el límite de uso de la API por ahora: espera un minuto y vuelve a intentar";
  else if (status === 529 || status >= 500) texto = "El servicio de Claude está ocupado en este momento: intenta de nuevo en unos minutos";
  else texto = `Claude rechazó la solicitud: ${msg.slice(0, 200) || "error desconocido"}`;
  return new ErrorNegocio(texto, status === 401 || status === 403 ? 502 : status === 429 || status >= 500 ? 503 : 400);
}

const auditar = (datos) => AuditoriaIA.create(datos).catch((e) => { console.error("auditoría IA:", e.message); return null; });

// --- Búsqueda local de candidatos ---------------------------------------------------
const VACIAS = new Set(["MTS", "MT", "DE", "DEL", "LA", "EL", "LOS", "LAS", "PARA", "CON", "SIN", "EN", "Y", "O", "POR", "UN", "UNA", "X", "A", "AL", "C", "S", "TIPO", "COLOR"]);
const normalizar = (s) => String(s || "")
  .normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase()
  .replace(/(\d),(\d)/g, "$1.$2")
  .replace(/(\d)\.0+\b/g, "$1")
  .replace(/(\d)([A-Z])/g, "$1 $2").replace(/([A-Z])(\d)/g, "$1 $2")
  .replace(/\b(PULGADAS?|PULG|PLG)\b/g, " ")
  .replace(/[^A-Z0-9./]+/g, " ")
  .replace(/(^|\s)\.|\.(?=\s|$)/g, " ")
  .trim();
const tokens = (s) => normalizar(s).split(/\s+/).filter((t) => t && !VACIAS.has(t));

// indice: [{ id, texto (nombre + descripciones de proveedores), tokens:Set }]
function crearIndice(productos, descripcionesProveedor = new Map()) {
  return productos.map((p) => {
    const extra = descripcionesProveedor.get(p.id) || [];
    return { producto: p, tokens: new Set(tokens(`${p.nombre} ${extra.join(" ")}`)), propios: new Set(tokens(p.nombre)) };
  });
}

function candidatos(descripcion, indice, n = 15) {
  const tl = [...new Set(tokens(descripcion))];
  if (!tl.length) return [];
  const resultados = [];
  for (const e of indice) {
    let s = 0;
    for (const t of tl) {
      const numero = /\d/.test(t);
      if (e.tokens.has(t)) s += numero ? 2.2 : t.length >= 3 ? 1 : 0.4;
      else if (!numero && t.length >= 4) {
        const pref = t.slice(0, 4);
        for (const pt of e.propios) { if (pt.startsWith(pref)) { s += 0.5; break; } }
      }
    }
    if (s > 0) resultados.push({ e, s: s / Math.sqrt(Math.max(e.propios.size, 3)) });
  }
  return resultados.sort((a, b) => b.s - a.s).slice(0, n).map((r) => r.e.producto);
}

// --- Calce con Claude ----------------------------------------------------------------
const HERR_CALCE = {
  name: "registrar_calces",
  description: "Registra, para cada línea, el producto del catálogo que corresponde y el tipo de calce.",
  input_schema: {
    type: "object",
    properties: {
      calces: {
        type: "array",
        items: {
          type: "object",
          properties: {
            linea: { type: "integer", description: "Número de la línea (L1, L2... sin la L)" },
            producto_id: { type: "integer", description: "id del candidato elegido, o 0 si ninguno sirve" },
            calce: { type: "string", enum: ["exacto", "equivalente", "parecido", "sin_producto"] },
            nota: { type: "string", description: "Nota corta en español (máx. 15 palabras): qué difiere o por qué no hay producto" },
          },
          required: ["linea", "producto_id", "calce", "nota"],
        },
      },
    },
    required: ["calces"],
  },
};

const SYSTEM_CALCE = `Eres el asistente de una ferretería chilena (Inversiones Kenott). Calzas descripciones de productos con el catálogo de la empresa.
Para cada línea recibes candidatos del catálogo (id | descripción estándar | unidad). Elige el que corresponde:
- "exacto": mismo producto, misma medida y unidad (aunque esté escrito distinto o con abreviaturas).
- "equivalente": mismo producto y medida, pero cambia la marca o el modelo comercial.
- "parecido": se parece pero difiere en algo importante (medida, calidad, presentación, unidad de venta). Indica qué difiere en la nota.
- "sin_producto": ningún candidato sirve. producto_id = 0.
Las medidas importan: 20 mm no es 25 mm, 1/2" no es 3/4", 25 kg no es 50 kg. Nunca inventes un id que no esté en los candidatos.
Pero si el producto es el mismo y solo cambia un dato secundario (largo de una broca con el mismo diámetro, color o presentación cercana,
"A-63" escrito como "A630", rollo vs. por metro), elige ese candidato como "parecido" y anota la diferencia: es mejor que "sin_producto".
Usa "sin_producto" solo si ningún candidato es el mismo tipo de producto con la medida principal correcta.
Notas cortas, en español.`;

async function calzarLineas(lineas, indice, { usuario, tipo, archivo } = {}) {
  const resultado = lineas.map((l) => ({ ...l, calce: undefined, candidatos: candidatos(`${l.descripcion} ${l.marca || ""}`, indice) }));
  let uso = { input_tokens: 0, output_tokens: 0 };
  const respuestas = [];
  // Cada bloque se numera desde L1 (antes se numeraba con el n° global y Claude a veces respondía desde 1 en el
  // segundo bloque: esas respuestas se perdían y las líneas 31+ quedaban "sin respuesta").
  const calzarBloque = async (parte) => {
    const texto = parte.map((l, k) => {
      const n = k + 1;
      const cands = l.candidatos.length
        ? l.candidatos.map((p) => `   ${p.id} | ${p.nombre} | ${p.unidad}`).join("\n")
        : "   (sin candidatos)";
      return `L${n}: "${l.descripcion}"${l.unidad ? ` [unidad: ${l.unidad}]` : ""}${l.marca ? ` [marca: ${l.marca}]` : ""}\n${cands}`;
    }).join("\n\n");
    const { datos, uso: u } = await llamar({
      system: SYSTEM_CALCE,
      contenido: [{ type: "text", text: `Calza estas ${parte.length} líneas (L1 a L${parte.length}) y responde una entrada por cada línea:\n\n${texto}` }],
      herramienta: HERR_CALCE,
      maxTokens: 6000,
    });
    uso = { input_tokens: uso.input_tokens + (u.input_tokens || 0), output_tokens: uso.output_tokens + (u.output_tokens || 0) };
    respuestas.push(datos);
    for (const c of datos.calces || []) {
      const l = parte[Number(c.linea) - 1];
      if (!l || l.calce) continue;
      const elegido = l.candidatos.find((p) => p.id === Number(c.producto_id)) || null;
      l.producto_id = elegido ? elegido.id : null;
      l.calce = elegido ? (c.calce === "sin_producto" ? "parecido" : c.calce) : "sin_producto";
      l.nota = /^placeholder$/i.test(String(c.nota || "").trim()) ? "" : c.nota || "";
    }
  };
  const BLOQUE = 25;
  for (let i = 0; i < resultado.length; i += BLOQUE) {
    try { await calzarBloque(resultado.slice(i, i + BLOQUE)); } catch (e) { if (i === 0) throw e; console.error("calce bloque", i, e.message); }
  }
  // Las que quedaron sin respuesta se vuelven a preguntar una vez
  const faltan = resultado.filter((l) => !l.calce && l.candidatos.length);
  for (let i = 0; i < faltan.length; i += BLOQUE) {
    try { await calzarBloque(faltan.slice(i, i + BLOQUE)); } catch (e) { console.error("calce reintento", e.message); }
  }
  // Si aun así no hay respuesta, se propone el mejor candidato por puntaje como "parecido", para revisar
  for (const l of resultado) {
    if (l.calce) continue;
    const mejor = l.candidatos[0];
    if (mejor) Object.assign(l, { producto_id: mejor.id, calce: "parecido", nota: "Propuesto por similitud: revisar" });
    else Object.assign(l, { producto_id: null, calce: "sin_producto", nota: "No hay productos parecidos en el catálogo" });
  }
  // Medidas: si el producto elegido tiene otra medida que la línea (20 MM vs 25 MM, 1/2" vs 3/4"), no se conecta.
  // Se busca entre los candidatos uno con la misma medida; si no hay, la línea queda sin producto (para crear o elegir).
  const { conflictoMedidas, mismasMedidas } = require("./medidas");
  for (const l of resultado) {
    if (!l.producto_id) continue;
    const elegido = l.candidatos.find((p) => p.id === Number(l.producto_id));
    if (!elegido) continue;
    const c = conflictoMedidas(l.descripcion, elegido.nombre);
    if (!c) continue;
    const otro = l.candidatos.find((p) => p.id !== elegido.id && mismasMedidas(l.descripcion, p.nombre) && !conflictoMedidas(l.descripcion, p.nombre));
    if (otro) Object.assign(l, { producto_id: otro.id, calce: "parecido", nota: `Medida corregida: ${c.a} (no ${c.b} de N° ${elegido.codigo ?? elegido.id})` });
    else Object.assign(l, { producto_id: null, calce: "sin_producto", nota: `La medida no calza (${c.a} vs ${c.b} en N° ${elegido.codigo ?? elegido.id} ${elegido.nombre}): elige otro o crea el producto` });
    // El candidato con otra medida no se propone primero
    l.candidatos = [...l.candidatos.filter((p) => !conflictoMedidas(l.descripcion, p.nombre)), ...l.candidatos.filter((p) => conflictoMedidas(l.descripcion, p.nombre))];
  }
  await auditar({ tipo: `calce_${tipo}`, archivo, usuario, modelo: MODELO(), entrada_tokens: uso.input_tokens, salida_tokens: uso.output_tokens, respuesta: respuestas });
  return resultado;
}

// --- Lista del cliente --------------------------------------------------------------
const HERR_LISTA = {
  name: "registrar_lineas",
  description: "Registra cada producto solicitado en la lista del cliente.",
  input_schema: {
    type: "object",
    properties: {
      lineas: {
        type: "array",
        items: {
          type: "object",
          properties: {
            descripcion: { type: "string", description: "Descripción tal como la escribe el cliente (incluye medidas y marca)" },
            cantidad: { type: "number" },
            unidad: { type: "string", description: "Unidad que indica el cliente, o vacío" },
          },
          required: ["descripcion", "cantidad"],
        },
      },
      cliente: { type: "string", description: "Nombre del cliente o institución si aparece, o vacío" },
      observaciones: { type: "string", description: "Algo relevante del documento (plazo, lugar de entrega), o vacío" },
    },
    required: ["lineas"],
  },
};

async function leerListaCliente(file, indice, usuario) {
  const contenido = await contenidoArchivo(file);
  const { datos, uso, truncado } = await llamar({
    system: "Lees listas de materiales que envían clientes de una ferretería chilena (Excel, PDF, Word o foto). Extrae cada producto pedido con su cantidad. Ignora encabezados, totales, firmas y textos que no son productos. La primera fila de las planillas de Mercado Público suele ser la descripción del proceso o proyecto (ej. «Adquisición de materiales para…», «Contratación de…», «Proyecto…»): NO es un producto, no la incluyas en lineas; ponla en observaciones. Si una cantidad no se lee, usa 1.",
    contenido: [...contenido, { type: "text", text: "Extrae todas las líneas de productos de este documento." }],
    herramienta: HERR_LISTA,
    maxTokens: 16000,
  });
  await auditar({ tipo: "lectura_lista_cliente", archivo: file.originalname, usuario, modelo: MODELO(), entrada_tokens: uso.input_tokens, salida_tokens: uso.output_tokens, respuesta: datos });
  const lineas = (datos.lineas || [])
    .filter((l) => l.descripcion && String(l.descripcion).trim())
    .map((l) => ({ descripcion: require("./textos").limpiarTexto(l.descripcion), cantidad: Number(l.cantidad) > 0 ? Number(l.cantidad) : 1, unidad: l.unidad || "" }));
  // La descripción del proyecto/proceso (primera fila de las planillas de Mercado Público) no se cotiza: se quita sola
  const quitadas = [];
  const esDescripcion = (l, k) => {
    const t = require("./textos").limpiarTexto(l.descripcion).toLowerCase();
    const obs = String(datos.observaciones || "").toLowerCase().slice(0, 60);
    if (obs && t.length > 20 && (t.startsWith(obs.slice(0, 40)) || obs.startsWith(t.slice(0, 40)))) return true;
    if (k > 1) return false; // solo las primeras filas
    return /^(adquisici[oó]n|contrataci[oó]n|compra de|suministro de|proyecto|servicio de|licitaci[oó]n|cotizaci[oó]n|solicitud de|requerimiento|reparaci[oó]n|mejoramiento|construcci[oó]n|mantenci[oó]n de|materiales (para|de))\b/.test(t) && (t.split(/\s+/).length >= 5 || t.length > 45);
  };
  const filtradas = lineas.filter((l, k) => { if (esDescripcion(l, k)) { quitadas.push(l.descripcion); return false; } return true; });
  if (!filtradas.length) throw new ErrorNegocio("No encontré productos en el archivo");
  const calzadas = await calzarLineas(filtradas, indice, { usuario, tipo: "lista_cliente", archivo: file.originalname });
  return { lineas: calzadas, cliente: datos.cliente || "", observaciones: datos.observaciones || quitadas[0] || "", truncado, quitadas };
}

// --- Cotización nuestra hecha fuera del sistema (Excel/PDF/foto de Kenott o Tactics) ---------
const HERR_COT_EXTERNA = {
  name: "registrar_cotizacion_externa",
  description: "Registra la cotización (hecha por Kenott o Tactics fuera del sistema) con sus líneas y precios tal cual.",
  input_schema: {
    type: "object",
    properties: {
      empresa: { type: "string", enum: ["kenott", "tactics", "no_se"], description: "Empresa que emite la cotización (Inversiones Kenott SpA o Tactics Inversiones SpA), por el logo o la razón social" },
      numero: { type: "string", description: "N° de la cotización tal como aparece. Omitir si no aparece" },
      fecha: { type: "string", description: "Fecha AAAA-MM-DD. Omitir si no aparece" },
      cliente: { type: "string", description: "Nombre del cliente (Señor(es)). Omitir si no aparece" },
      rut_cliente: { type: "string", description: "RUT del cliente. Omitir si no aparece" },
      id_solicitud: { type: "string", description: "ID de Mercado Público u otro ID de la solicitud (ej. 2436-1811-COT26). Omitir si no aparece" },
      proyecto: { type: "string", description: "Descripción o nombre del proyecto. Omitir si no aparece" },
      plazo_entrega: { type: "string" },
      lugar_entrega: { type: "string" },
      precios_incluyen_iva: { type: "boolean", description: "true si los precios unitarios de las líneas incluyen IVA" },
      total_neto: { type: "number", description: "Total neto (sin IVA). Omitir si no aparece" },
      lineas: {
        type: "array",
        items: {
          type: "object",
          properties: {
            descripcion: { type: "string", description: "Descripción tal cual aparece en la cotización" },
            unidad: { type: "string" },
            cantidad: { type: "number" },
            precio_unitario: { type: "number", description: "Precio unitario tal cual aparece" },
            total_linea: { type: "number", description: "Total de la línea. Omitir si no aparece" },
          },
          required: ["descripcion", "cantidad", "precio_unitario"],
        },
      },
    },
    required: ["lineas"],
  },
};

async function leerCotizacionExterna(file, indice, usuario) {
  const contenido = await contenidoArchivo(file);
  const { datos, uso, truncado } = await llamar({
    system: "Lees cotizaciones de una ferretería chilena (Inversiones Kenott SpA o Tactics Inversiones SpA) hechas fuera del sistema, en Excel, PDF o foto. Extrae el encabezado si aparece y cada línea de producto con su descripción, unidad, cantidad y precio unitario exactamente como están. No inventes datos que no aparecen. Ignora totales, condiciones comerciales y firmas como líneas.",
    contenido: [...contenido, { type: "text", text: "Extrae la cotización completa." }],
    herramienta: HERR_COT_EXTERNA,
    maxTokens: 16000,
  });
  await auditar({ tipo: "lectura_cotizacion_externa", archivo: file.originalname, usuario, modelo: MODELO(), entrada_tokens: uso.input_tokens, salida_tokens: uso.output_tokens, respuesta: datos });
  const iva = !!datos.precios_incluyen_iva;
  const lineas = (datos.lineas || [])
    .filter((l) => l.descripcion && String(l.descripcion).trim())
    .map((l) => {
      const cant = Number(l.cantidad) > 0 ? Number(l.cantidad) : 1;
      let unit = Number(l.precio_unitario) || (Number(l.total_linea) > 0 ? Number(l.total_linea) / cant : 0);
      if (iva) unit /= 1.19;
      return { descripcion: require("./textos").limpiarTexto(l.descripcion), cantidad: cant, unidad: l.unidad || "", precio: Math.round(unit) };
    });
  if (!lineas.length) throw new ErrorNegocio("No encontré productos con precio en el archivo");
  const calzadas = await calzarLineas(lineas, indice, { usuario, tipo: "cotizacion_externa", archivo: file.originalname });
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(datos.fecha || "") ? datos.fecha : null;
  return {
    lineas: calzadas, truncado,
    encabezado: {
      empresa: ["kenott", "tactics"].includes(datos.empresa) ? datos.empresa : null,
      numero: datos.numero || null, fecha, cliente: datos.cliente || "", rut_cliente: datos.rut_cliente || "",
      id_solicitud: datos.id_solicitud || "", proyecto: datos.proyecto || "", plazo_entrega: datos.plazo_entrega || "",
      lugar_entrega: datos.lugar_entrega || "", total_neto: Number(datos.total_neto) || null,
    },
  };
}

// --- Documento de proveedor (cotización o factura) -----------------------------------
const HERR_PROVEEDOR = {
  name: "registrar_documento",
  description: "Registra los datos de la cotización o factura del proveedor, línea por línea.",
  input_schema: {
    type: "object",
    properties: {
      proveedor: { type: "string", description: "Nombre comercial del proveedor (corto, ej. MADESUR, CYC, SODIMAC)" },
      razon_social: { type: "string" },
      rut: { type: "string" },
      cliente_razon_social: { type: "string", description: "A nombre de quién se emite el documento (Señor(es), Cliente, Receptor, Razón social del comprador). Omitir si no aparece" },
      cliente_rut: { type: "string", description: "RUT del comprador / receptor del documento. Omitir si no aparece" },
      tipo_documento: { type: "string", enum: ["cotizacion", "factura", "boleta", "web", "otro"] },
      numero_documento: { type: "string", description: "N° de cotización o factura tal como aparece" },
      fecha: { type: "string", description: "Fecha del documento en formato AAAA-MM-DD" },
      valido_hasta: { type: "string", description: "Fecha hasta la que vale la cotización (AAAA-MM-DD), si el documento la indica. Omitir si no aparece" },
      validez_dias: { type: "number", description: "Días de validez de la cotización si se indican así (ej. 'validez 3 días'). Omitir si no aparece" },
      precios_incluyen_iva: { type: "boolean", description: "true si los precios unitarios de las líneas incluyen IVA (típico en boletas y tiendas web)" },
      total_neto: { type: "number", description: "Total neto del documento (sin IVA). Omitir si no aparece" },
      total_documento: { type: "number", description: "Total final con IVA. Omitir si no aparece" },
      lineas: {
        type: "array",
        items: {
          type: "object",
          properties: {
            descripcion: { type: "string", description: "Descripción tal cual la escribe el proveedor" },
            codigo_proveedor: { type: "string" },
            marca: { type: "string" },
            unidad: { type: "string" },
            cantidad: { type: "number" },
            precio_unitario: { type: "number", description: "Precio unitario tal como aparece (después de descuentos de línea si los hay). Omitir si no aparece" },
            total_linea: { type: "number", description: "Total de la línea. Omitir si no aparece" },
            unidades_por_pack: { type: "number", description: "Si el precio es de un pack, set o kit con varias unidades del mismo producto (ej. 'pack x4', 'set de 4', '4 unidades'), cuántas unidades trae. Omitir si es por unidad" },
          },
          required: ["descripcion", "cantidad"],
        },
      },
    },
    required: ["proveedor", "lineas"],
  },
};

// extraido: lectura ya hecha (bandeja de documentos) para no leer dos veces
async function leerDocumentoProveedor(file, indice, usuario, extraido) {
  const r = extraido || await extraerDocumento(file, usuario);
  const calzadas = await calzarLineas(r.lineas, indice, { usuario, tipo: "documento_proveedor", archivo: file.originalname });
  return { ...r, lineas: calzadas };
}

// XML de factura electrónica (DTE): se lee directo, exacto y sin IA; lo demás (PDF, foto) con Claude
async function extraerDocumento(file, usuario) {
  const dte = require("./dte");
  if (dte.esXML(file)) {
    const [uno] = dte.leerDTE(file.buffer);
    if (!uno.datos.lineas.length) throw new ErrorNegocio("El XML no trae líneas de productos");
    return uno.datos;
  }
  return extraerDocumentoProveedor(file, usuario);
}

// Solo la lectura del documento (encabezado, líneas con precio neto y control de totales), sin calzar
async function extraerDocumentoProveedor(file, usuario) {
  const contenido = await contenidoArchivo(file);
  const { datos, uso, truncado } = await llamar({
    system: "Lees cotizaciones y facturas de proveedores de una ferretería chilena. Extrae proveedor, número, fecha y cada línea con descripción, unidad, cantidad y precio unitario. Los montos chilenos usan punto como separador de miles ($1.392 = 1392). Si hay descuento por línea, el precio unitario es el que queda después del descuento.",
    contenido: [...contenido, { type: "text", text: "Extrae los datos de este documento." }],
    herramienta: HERR_PROVEEDOR,
    maxTokens: 16000,
  });
  await auditar({ tipo: "lectura_documento_proveedor", archivo: file.originalname, usuario, modelo: MODELO(), entrada_tokens: uso.input_tokens, salida_tokens: uso.output_tokens, respuesta: datos });

  const conIva = !!datos.precios_incluyen_iva;
  // Reglas 1 y 2: precio unitario neto
  const lineas = (datos.lineas || []).filter((l) => l.descripcion).map((l) => {
    const cant = Number(l.cantidad) > 0 ? Number(l.cantidad) : 1;
    let unit = Number(l.precio_unitario) > 0 ? Number(l.precio_unitario) : (Number(l.total_linea) > 0 ? Number(l.total_linea) / cant : 0);
    const totalLinea = Number(l.total_linea) > 0 ? Number(l.total_linea) : unit * cant;
    if (conIva) unit /= 1.19;
    return {
      descripcion: String(l.descripcion).trim(), codigo_proveedor: l.codigo_proveedor || "", marca: l.marca || "",
      unidad: l.unidad || "", cantidad: cant, precio_neto: Math.round(unit), total_linea: Math.round(totalLinea),
      pack: Number(l.unidades_por_pack) > 1 ? Math.round(Number(l.unidades_por_pack)) : null,
    };
  });
  if (!lineas.length) throw new ErrorNegocio("No encontré líneas de productos en el documento");

  // Control: la suma de las líneas debe dar el total del documento
  const suma = lineas.reduce((s, l) => s + l.total_linea, 0);
  const referencia = conIva ? Number(datos.total_documento) || null : Number(datos.total_neto) || (Number(datos.total_documento) ? Number(datos.total_documento) / 1.19 : null);
  const control = {
    suma_lineas: Math.round(suma),
    total_documento: referencia ? Math.round(referencia) : null,
    cuadra: referencia ? Math.abs(suma - referencia) <= Math.max(2, referencia * 0.01) : null,
    precios_incluyen_iva: conIva,
  };

  return {
    encabezado: {
      proveedor: String(datos.proveedor || "").trim().toUpperCase(), razon_social: datos.razon_social || "", rut: datos.rut || "",
      cliente_razon_social: datos.cliente_razon_social || "", cliente_rut: datos.cliente_rut || "",
      tipo_documento: datos.tipo_documento || "cotizacion", numero_documento: datos.numero_documento || "",
      fecha: /^\d{4}-\d{2}-\d{2}$/.test(datos.fecha || "") ? datos.fecha : null,
      valido_hasta: /^\d{4}-\d{2}-\d{2}$/.test(datos.valido_hasta || "") ? datos.valido_hasta : null,
      validez_dias: Number(datos.validez_dias) > 0 ? Math.round(Number(datos.validez_dias)) : null,
      total_documento: Number(datos.total_documento) > 0 ? Math.round(Number(datos.total_documento)) : null,
    },
    control, lineas, truncado,
  };
}

// --- Documento emitido en el portal del SII (factura o guía de despacho) ------------------------
const HERR_SII = {
  name: "registrar_documento_sii",
  description: "Registra los datos del documento tributario electrónico emitido en el SII.",
  input_schema: {
    type: "object",
    properties: {
      tipo: { type: "string", enum: ["factura", "factura_exenta", "guia", "nota_credito", "otro"] },
      folio: { type: "string", description: "N° de folio del documento" },
      fecha: { type: "string", description: "Fecha de emisión AAAA-MM-DD" },
      rut_emisor: { type: "string" }, razon_social_emisor: { type: "string" },
      rut_receptor: { type: "string" }, razon_social_receptor: { type: "string" },
      neto: { type: "number" }, iva: { type: "number" }, exento: { type: "number" }, total: { type: "number" },
      referencia_oc: { type: "string", description: "N° de orden de compra referenciada, si aparece" },
      referencia_factura: { type: "string", description: "Nota de crédito: N° de la factura que corrige, si aparece" },
      copia: { type: "string", enum: ["original", "cedible"], description: "cedible si el documento dice CEDIBLE (o 'CEDIBLE CON SU FACTURA' en guías); si no, original" },
      acuse: {
        type: "object",
        description: "Acuse de recibo al pie (Nombre, RUT, Fecha, Recinto, Firma). Solo si está llenado a mano o firmado.",
        properties: {
          firmado: { type: "boolean", description: "true si el acuse tiene firma o datos escritos a mano" },
          nombre: { type: "string" }, fecha: { type: "string", description: "AAAA-MM-DD" }, recinto: { type: "string" },
        },
      },
    },
    required: ["tipo", "folio", "fecha", "total", "copia"],
  },
};
async function leerDocumentoSII(file, usuario) {
  // XML del SII: se lee exacto, sin IA (tipo, folio, montos y la factura que corrige una nota de crédito)
  const dte = require("./dte");
  if (dte.esXML(file)) {
    const [d] = dte.leerDTE(file.buffer);
    const e = d.datos.encabezado;
    return { tipo: e.tipo_documento === "factura" && e.tipo_dte === 34 ? "factura_exenta" : e.tipo_documento, folio: e.numero_documento, fecha: e.fecha,
      rut_emisor: e.rut, razon_social_emisor: e.razon_social, rut_receptor: e.cliente_rut, razon_social_receptor: e.cliente_razon_social,
      neto: e.neto, iva: e.iva, total: e.total_documento, referencia_factura: d.datos.referencia_factura, origen: "xml" };
  }
  const contenido = await contenidoArchivo(file);
  const { datos, uso } = await llamar({
    system: "Lees documentos tributarios electrónicos chilenos emitidos en el portal del SII (factura electrónica 33, factura exenta 34, guía de despacho 52, nota de crédito 61), en PDF o en foto. Extrae tipo, folio, fecha, RUT y razón social del emisor y del receptor, montos neto, IVA, exento y total, y la OC referenciada si aparece. Indica si es la copia CEDIBLE (dice 'CEDIBLE' abajo) u ORIGINAL, y si el acuse de recibo del pie está llenado a mano o firmado (nombre, fecha, recinto). Los montos chilenos usan punto como separador de miles ($1.392 = 1392).",
    contenido: [...contenido, { type: "text", text: "Extrae los datos de este documento." }],
    herramienta: HERR_SII,
    maxTokens: 1500,
  });
  await auditar({ tipo: "lectura_documento_sii", archivo: file.originalname, usuario, modelo: MODELO(), entrada_tokens: uso.input_tokens, salida_tokens: uso.output_tokens, respuesta: datos });
  return datos;
}

// --- Relevancia de procesos de Mercado Público ----------------------------------------
const HERR_RELEVANCIA = {
  name: "clasificar_procesos",
  description: "Entrega, para cada proceso de compra, qué tanto calza con lo que vende la empresa.",
  input_schema: {
    type: "object",
    properties: {
      resultados: {
        type: "array",
        items: {
          type: "object",
          properties: {
            codigo: { type: "string" },
            puntaje: { type: "integer", description: "0 a 100" },
            motivo: { type: "string", description: "Máximo 12 palabras, en español" },
          },
          required: ["codigo", "puntaje", "motivo"],
        },
      },
    },
    required: ["resultados"],
  },
};

const SYSTEM_RELEVANCIA = `Eres el encargado comercial de Inversiones Kenott, una empresa de la Región del Maule (Chile) que VENDE productos de ferretería y afines al Estado vía Mercado Público (Compra Ágil y licitaciones). No presta servicios técnicos especializados: vende y despacha productos.
Recibirás el resumen de su catálogo y una lista de procesos de compra. Para cada proceso da un puntaje de 0 a 100 según qué parte de lo pedido podría vender Kenott con su catálogo o con productos del mismo rubro:
- 80-100: casi todo lo pedido son productos del rubro (ferretería, construcción, eléctricos, gasfitería, pinturas, herramientas, maderas, fijaciones, EPP, aseo o similares del catálogo).
- 50-79: una parte importante son productos del rubro, o productos parecidos que se consiguen con proveedores habituales de ferretería.
- 20-49: poco relacionado; solo algún producto suelto del rubro.
- 0-19: no es del rubro. Ej.: reparación o mantención de equipos médicos, industriales o vehículos; servicios profesionales; alimentos; medicamentos e insumos clínicos; computación; pasajes; arriendos; capacitaciones.
Ojo: "reparación", "mantención" o "mejoramiento" de un EDIFICIO o recinto que pide MATERIALES sí puede ser del rubro; la reparación de un EQUIPO (médico, computacional, vehículo) no lo es.
No inventes: juzga solo con lo que dice el proceso. El motivo debe decir qué se pide y por qué calza o no.`;

// procesos: [{ codigo, nombre, descripcion, organismo, productos: [texto] }]
// resumenCatalogo: texto con las categorías y ejemplos del catálogo
async function clasificarProcesos(procesos, resumenCatalogo, { usuario = "sistema" } = {}) {
  const BLOQUE = 40;      // procesos por consulta
  const PARALELO = 3;     // consultas a la vez
  const salida = new Map();
  let uso = { input_tokens: 0, output_tokens: 0 };
  const bloques = [];
  for (let i = 0; i < procesos.length; i += BLOQUE) bloques.push(procesos.slice(i, i + BLOQUE));
  const unBloque = async (parte) => {
    const texto = parte.map((p) => {
      const prods = (p.productos || []).filter(Boolean).slice(0, 12).map((x) => String(x).slice(0, 140));
      return [
        `### ${p.codigo}`,
        `Nombre: ${String(p.nombre || "").slice(0, 300)}`,
        p.descripcion ? `Descripción: ${String(p.descripcion).replace(/\s+/g, " ").slice(0, 400)}` : "",
        p.organismo ? `Organismo: ${p.organismo}` : "",
        prods.length ? `Productos: ${prods.join(" | ")}` : "",
      ].filter(Boolean).join("\n");
    }).join("\n\n");
    const { datos, uso: u } = await llamar({
      system: SYSTEM_RELEVANCIA,
      contenido: [{ type: "text", text: `CATÁLOGO DE KENOTT (categorías con ejemplos):\n${resumenCatalogo}\n\nPROCESOS A CLASIFICAR (${parte.length}):\n\n${texto}` }],
      herramienta: HERR_RELEVANCIA,
      maxTokens: 6000,
    });
    uso = { input_tokens: uso.input_tokens + (u.input_tokens || 0), output_tokens: uso.output_tokens + (u.output_tokens || 0) };
    for (const r of datos.resultados || []) {
      const codigo = String(r.codigo || "").trim();
      if (!parte.some((p) => p.codigo === codigo)) continue;
      salida.set(codigo, { puntaje: Math.max(0, Math.min(100, Math.round(Number(r.puntaje) || 0))), motivo: String(r.motivo || "").slice(0, 250) });
    }
  };
  let error = null;
  const cola = [...bloques];
  await Promise.all(Array.from({ length: Math.min(PARALELO, bloques.length) }, async () => {
    while (cola.length) {
      const parte = cola.shift();
      try { await unBloque(parte); } catch (e) { error = e; }
    }
  }));
  if (procesos.length) await auditar({ tipo: "relevancia_mercado_publico", archivo: `${procesos.length} procesos`, usuario, modelo: MODELO(), entrada_tokens: uso.input_tokens, salida_tokens: uso.output_tokens, respuesta: Object.fromEntries(salida) });
  if (error && !salida.size) throw error;
  return salida;
}


// --- Bases de licitación: lee bases, anexos y el foro de preguntas para la Ficha de licitación ---------------
const HERRAMIENTA_BASES = {
  name: "registrar_bases",
  description: "Registra lo clave de las bases de una licitación pública chilena (Mercado Público, Ley 19.886)",
  input_schema: {
    type: "object",
    properties: {
      resumen: { type: "string", description: "Qué se compra, en 2 o 3 frases simples" },
      presupuesto: { type: ["number", "null"], description: "Presupuesto disponible TOTAL con IVA en pesos, si las bases lo informan" },
      presupuesto_neto: { type: ["boolean", "null"], description: "true si el monto informado es NETO (sin IVA)" },
      lugar_entrega: { type: ["string", "null"] },
      plazo_entrega: { type: ["string", "null"], description: "Plazo de entrega exigido o máximo, ej. '10 días hábiles'" },
      vigencia_oferta: { type: ["string", "null"] },
      forma_pago: { type: ["string", "null"], description: "Ej. 30 días desde la factura" },
      adjudicacion: { type: ["string", "null"], description: "Total, por línea o por grupo" },
      criterios: { type: "array", description: "Cuadro de evaluación", items: { type: "object", properties: { criterio: { type: "string" }, peso: { type: ["number", "null"], description: "Porcentaje" }, detalle: { type: ["string", "null"], description: "Cómo se calcula el puntaje, breve" } }, required: ["criterio"] } },
      grupos: { type: "array", items: { type: "object", properties: { nombre: { type: "string" }, monto: { type: ["number", "null"], description: "Con IVA" } }, required: ["nombre"] } },
      garantias: { type: "array", items: { type: "object", properties: { tipo: { type: "string", description: "Seriedad de la oferta, fiel cumplimiento…" }, monto: { type: ["string", "null"] }, detalle: { type: ["string", "null"] } }, required: ["tipo"] } },
      fechas: { type: "array", description: "Hitos: preguntas, respuestas, cierre, apertura, adjudicación, visita a terreno", items: { type: "object", properties: { hito: { type: "string" }, fecha: { type: "string" } }, required: ["hito", "fecha"] } },
      documentos: { type: "array", description: "TODOS los documentos o anexos que se deben adjuntar a la oferta", items: { type: "object", properties: {
        doc: { type: "string", description: "Nombre corto, ej. 'Anexo N°1 Identificación del oferente'" },
        tipo: { type: "string", enum: ["administrativo", "tecnico", "economico"] },
        obligatorio: { type: "boolean" },
        inadmisible: { type: "boolean", description: "true si las bases dicen que no presentarlo deja la oferta fuera de bases / inadmisible" },
        desde_registro: { type: "boolean", description: "true SOLO si las bases dicen expresamente que se toma del Registro de Proveedores y no hay que adjuntarlo" },
        suma_puntaje: { type: "boolean", description: "true si presentarlo da puntaje en los criterios de evaluación (ej. pacto o programa de integridad), aunque sea opcional" },
        anexo_para_rellenar: { type: "boolean", description: "true si es un formulario o anexo que entrega el organismo para completar" },
        detalle: { type: ["string", "null"], description: "Qué se pide EXACTAMENTE: formato (copia simple, original, firmado, con firma electrónica), vigencia exigida, y si además del documento se pide una declaración o formulario (ej. 'Copia de patente municipal vigente al cierre; si está exento, certificado municipal de exención')" } }, required: ["doc", "tipo", "obligatorio"] } },
      es_segundo_llamado: { type: ["boolean", "null"], description: "true si es un segundo (o nuevo) llamado porque el anterior quedó desierto o se declaró inadmisible" },
      codigo_llamado_anterior: { type: ["string", "null"], description: "ID del llamado anterior si las bases o el decreto lo mencionan (ej. 4404-45-LE26)" },
      lugares_entrega: { type: "array", description: "TODOS los lugares de despacho si son varios (escuelas, establecimientos, bodegas)", items: { type: "object", properties: { nombre: { type: "string" }, direccion: { type: ["string", "null"] }, comuna: { type: ["string", "null"] } }, required: ["nombre"] } },
      monto_tope: { type: ["number", "null"], description: "Monto máximo que no se puede superar, si las bases lo dicen (puede ser distinto del presupuesto referencial)" },
      monto_tope_neto: { type: ["boolean", "null"], description: "true si el monto tope es NETO" },
      preguntas: { type: "array", description: "Foro de preguntas y respuestas, si el archivo las trae", items: { type: "object", properties: { pregunta: { type: "string" }, respuesta: { type: ["string", "null"] }, fecha: { type: ["string", "null"] } }, required: ["pregunta"] } },
      alertas: { type: "array", items: { type: "string" }, description: "Lo que puede dejar la oferta fuera o costar caro: visita obligatoria, muestras, garantías altas, multas, plazos muy cortos, requisitos de experiencia" },
    },
    required: ["resumen", "criterios", "documentos", "alertas"],
  },
};

async function analizarBases(archivos, { usuario = "sistema", codigo = "" } = {}) {
  const contenido = [];
  for (const f of archivos.slice(0, 6)) {
    contenido.push({ type: "text", text: `Archivo: ${f.originalname}` });
    contenido.push(...(await contenidoArchivo(f)));
  }
  contenido.push({ type: "text", text: "Lee estos archivos de la licitación y registra lo clave con la herramienta." });
  const system = `Eres analista de licitaciones públicas en Chile (Ley 19.886 de Compras Públicas y su reglamento). Lees las bases administrativas y técnicas, sus anexos y el foro de preguntas de un proceso de Mercado Público para una ferretería que oferta (Inversiones Kenott SpA o Tactics Inversiones SpA).
Reglas:
- Lista TODOS los documentos que hay que adjuntar a la oferta (administrativos, técnicos y económicos). Marca inadmisible=true cuando las bases digan que su falta deja la oferta fuera de bases, inadmisible o no evaluada.
- desde_registro=true SOLO si las bases dicen expresamente que ese documento se obtiene del Registro de Proveedores y no se debe adjuntar. Si piden adjuntarlo, aunque esté en el Registro, es false.
- Los montos en pesos chilenos como número entero. Si el presupuesto se informa neto, indícalo con presupuesto_neto=true.
- No inventes: si algo no está, déjalo en null o fuera de la lista.
- Las alertas, cortas y concretas.
- Si hay varios lugares de entrega, lístalos todos en lugares_entrega y agrega una alerta con cuántos son (el flete sube el costo).
- Si hay monto máximo o tope (ej. "la oferta no podrá superar…"), indícalo en monto_tope y en una alerta: superarlo deja la oferta fuera.
- Si es segundo llamado, dilo en una alerta y anota el ID del anterior si aparece.
- Incluye también los documentos que se piden de forma indirecta (ej. "declaración jurada simple", "formulario de garantía", "ficha técnica si oferta equivalente").`;
  const { datos, uso } = await llamar({ system, contenido, herramienta: HERRAMIENTA_BASES, maxTokens: 12000 });
  await auditar({ tipo: "bases_licitacion", archivo: `${codigo} · ${archivos.map((f) => f.originalname).join(", ")}`.slice(0, 250), usuario, modelo: MODELO(), entrada_tokens: uso.input_tokens, salida_tokens: uso.output_tokens, respuesta: datos });
  return datos || {};
}

// --- Llamado anterior desierto: lee el acta/decreto de deserción o la pantalla del proceso anterior --------------
const HERRAMIENTA_LLAMADO = {
  name: "registrar_llamado_anterior",
  description: "Registra por qué el llamado anterior quedó desierto y qué ofertas recibió",
  input_schema: { type: "object", properties: {
    codigo: { type: ["string", "null"], description: "ID del llamado anterior" },
    motivo: { type: "string", description: "Por qué quedó desierto, según el acta o decreto (si no lo dice, la causa más probable con lo que se ve, aclarando que es probable)" },
    motivo_confirmado: { type: "boolean", description: "true si el motivo está escrito en el documento; false si es una deducción" },
    presupuesto: { type: ["number", "null"], description: "Presupuesto o monto disponible informado, en pesos" },
    presupuesto_neto: { type: ["boolean", "null"] },
    ofertas: { type: "array", items: { type: "object", properties: { proveedor: { type: "string" }, rut: { type: ["string", "null"] }, monto: { type: ["number", "null"], description: "Monto ofertado en pesos" }, motivo_rechazo: { type: ["string", "null"], description: "Por qué no se adjudicó esa oferta, si se informa" } }, required: ["proveedor"] } },
    documentos_que_faltaron: { type: "array", items: { type: "string" }, description: "Documentos que dejaron ofertas fuera, si el acta lo dice" },
    precio_techo: { type: ["number", "null"], description: "Monto máximo recomendado para ofertar ahora (neto), si se puede deducir del presupuesto o de las ofertas rechazadas" },
    recomendacion: { type: "string", description: "Qué hacer distinto en este llamado, en 2 o 3 frases concretas" },
  }, required: ["motivo", "ofertas", "recomendacion"] },
};
async function analizarLlamadoAnterior(archivos, { usuario = "sistema", codigo = "" } = {}) {
  const contenido = [];
  for (const f of archivos.slice(0, 6)) { contenido.push({ type: "text", text: `Archivo: ${f.originalname}` }); contenido.push(...(await contenidoArchivo(f))); }
  contenido.push({ type: "text", text: `Estos archivos son del llamado ANTERIOR (desierto) de la licitación ${codigo}. Registra por qué quedó desierto y las ofertas recibidas.` });
  const system = `Eres analista de licitaciones públicas en Chile. Lees el acta de evaluación, el decreto de deserción o la pantalla de un proceso anterior que quedó desierto, para que una ferretería oferte bien en el nuevo llamado.
Si todas las ofertas superaron el presupuesto, el precio techo es el presupuesto (neto si así se informa). Si no hay presupuesto informado pero todas fueron rechazadas por precio, el techo recomendable es menor que la oferta más baja.
No inventes montos ni RUT. Si el motivo no está escrito, dedúcelo y marca motivo_confirmado=false.`;
  const { datos, uso } = await llamar({ system, contenido, herramienta: HERRAMIENTA_LLAMADO, maxTokens: 4000 });
  await auditar({ tipo: "llamado_anterior", archivo: `${codigo} · ${archivos.map((f) => f.originalname).join(", ")}`.slice(0, 250), usuario, modelo: MODELO(), entrada_tokens: uso.input_tokens, salida_tokens: uso.output_tokens, respuesta: datos });
  return datos || {};
}

module.exports = {
  analizarLlamadoAnterior,
  analizarBases,
  extraerDocumento,
  clasificarProcesos,
  calzarLineas,
  llamar, auditar,
  iaConfigurada, setClienteIA, MODELO, leerListaCliente, leerCotizacionExterna, leerDocumentoProveedor, extraerDocumentoProveedor, leerDocumentoSII, crearIndice, candidatos, normalizar, contenidoArchivo,
};
