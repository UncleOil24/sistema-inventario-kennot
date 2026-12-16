const sequelize = require("../../config/database");
const { Op } = require("sequelize");
const Licitacion = require("../models/Licitacion");
const { handler, ErrorNegocio } = require("../services/erp");
const mp = require("../services/mercadoPublico");
const { distanciaDe } = require("../services/zona");
const trabajos = require("../services/trabajos");
const { getParametros } = require("../services/parametros");
const { firma } = require("../middlewares/auth");

// GET /api/mercado-publico/licitaciones?vista=nuevas|abiertas|cotizadas|descartadas|todas&fuente=compra_agil|licitacion&busqueda=&todas_regiones=1
// Respaldo del despertador de GitHub: si alguien abre Merc. Público y no se ha revisado en este turno, arranca sola
// (como mucho un intento cada 30 min, para no gastar consultas si Mercado Público está fallando).
let ultimoIntentoAuto = 0;
const listar = handler(async (req, res) => {
  const params = await getParametros();
  if (params.mp_automatico === "si" && mp.ticketConfigurado() && mp.tocaRevisar(params) && Date.now() - ultimoIntentoAuto > 30 * 60e3) {
    ultimoIntentoAuto = Date.now();
    trabajos.iniciar("mercado_publico", (avisar) => mp.sincronizar({ onProgreso: avisar }));
  }
  await mp.aplicarRelevanciaMinima(params);
  const { vista = "abiertas", busqueda, fuente } = req.query;
  const where = {};
  if (fuente === "compra_agil" || fuente === "licitacion") where.fuente = fuente;
  if (vista === "abiertas" || vista === "nuevas") {
    // Abiertas: todo lo que aún se puede postular, también lo ya cotizado o postulado (con su marca); no lo descartado
    where.estado_interno = vista === "nuevas" ? "nueva" : { [Op.ne]: "descartada" };
    where[Op.or] = [{ fecha_cierre: null }, { fecha_cierre: { [Op.gte]: new Date() } }];
  }
  if (vista === "descartadas") where.estado_interno = "descartada";
  // Cotizadas = abiertas y las que cerraron hace poco sin marcar postulada (pueden tener segundo llamado: se
  // revisan solas en Mercado Público, como mucho una vez cada 6 horas)
  if (vista === "cotizadas") {
    where.estado_interno = "cotizada";
    where[Op.or] = [{ fecha_cierre: null }, { fecha_cierre: { [Op.gte]: new Date(Date.now() - 15 * 86400000) } }];
    const porRevisar = await Licitacion.findAll({ where: { estado_interno: "cotizada", fecha_cierre: { [Op.lt]: new Date(), [Op.gte]: new Date(Date.now() - 15 * 86400000) },
      updatedAt: { [Op.lt]: new Date(Date.now() - 6 * 3600000) } }, limit: 10 });
    for (const l of porRevisar) { try { await mp.refrescarCierre(l); l.changed("updatedAt", true); await l.save({ silent: false }); } catch (e) { console.error("cierre", l.codigo, e.message); } }
  }
  if (vista === "postuladas") where.estado_interno = "postulada";
  if (busqueda) {
    const q = `%${busqueda}%`;
    where[Op.and] = [{ [Op.or]: [{ nombre: { [Op.iLike]: q } }, { organismo: { [Op.iLike]: q } }, { codigo: { [Op.iLike]: q } }, { comuna: { [Op.iLike]: q } }] }];
  }
  const orden = vista === "postuladas" ? [["postulada_en", "DESC"], ["codigo", "ASC"]] : ["cotizadas", "todas", "descartadas"].includes(vista) ? [["fecha_cierre", "DESC NULLS FIRST"]] : [["prioridad", "DESC"], ["fecha_cierre", "ASC"], ["codigo", "ASC"]];
  const filas = await Licitacion.findAll({ where, order: orden, limit: 500, attributes: { exclude: ["analisis", "preguntas"] } });
  // Región, monto mínimo y organismos excluidos de Config. (en "Descartadas" y "Todas" se ve todo)
  const filtrar = vista === "postuladas" ? () => true : vista === "descartadas" || vista === "todas" ? (l) => req.query.todas_regiones === "1" || mp.enZona(l, params)
    : req.query.todas_regiones === "1" ? (l) => mp.visible({ ...l.get(), region: null }, params) : (l) => mp.visible(l, params);
  // Orden: primero las abiertas (la que cierra antes, arriba), después las cerradas (la más reciente, arriba)
  const ahora = Date.now();
  const tCierre = (l) => (l.fecha_cierre ? new Date(l.fecha_cierre).getTime() : Infinity);
  const visibles = filas.filter(filtrar);
  if (vista !== "postuladas") visibles.sort((a, b) => {
    const ab = tCierre(a) >= ahora, bb = tCierre(b) >= ahora;
    if (ab !== bb) return ab ? -1 : 1;
    return ab ? tCierre(a) - tCierre(b) : tCierre(b) - tCierre(a);
  });
  // Cotizaciones hechas para cada proceso (por su ID de solicitud): qué empresa postuló
  const codigos = visibles.map((l) => l.codigo.toUpperCase());
  const [cots] = codigos.length ? await sequelize.query(`SELECT id, numero, empresa, estado, total, creado_por, "createdAt" AS fecha, UPPER(id_solicitud) AS sol FROM cotizaciones
    WHERE UPPER(id_solicitud) IN (:codigos) AND estado NOT IN ('rechazada','vencida') ORDER BY id`, { replacements: { codigos } }) : [[]];
  const postuladas = await cotizacionesPostuladas(visibles);
  const data = visibles.map((l) => ({ ...l.get(), distancia: distanciaDe(l), ficha: mp.fichaUrl(l), cotizaciones: cots.filter((c) => c.sol === l.codigo.toUpperCase()), cotizacion_postulada: postuladas[l.postulada_cotizacion_id] || null }));
  res.json({
    ok: true,
    data: {
      licitaciones: data,

      ticket: mp.ticketConfigurado(),
      ultima_sincronizacion: params.mp_ultima_sincronizacion || null,
      ultimos_avisos: params.mp_ultimos_avisos || "",
      regiones: params.mp_regiones,
      radio_km: Number(params.mp_radio_km) || 0,
      monto_minimo: Number(params.mp_monto_minimo) || 0,
      relevancia_minima: Number(params.mp_relevancia_minima) || 0,
      compra_agil: params.mp_compra_agil !== "0",
      sincronizando: trabajos.ultimo("mercado_publico"),
      consultas: await mp.usoConsultas(),
    },
  });
});

// Cotización con que se postuló cada proceso (número, empresa, total y en qué terminó)
const cotizacionesPostuladas = async (lics) => {
  const ids = [...new Set(lics.map((l) => l.postulada_cotizacion_id).filter(Boolean))];
  if (!ids.length) return {};
  const [rows] = await sequelize.query(`SELECT id, numero, empresa, estado, total, creado_por FROM cotizaciones WHERE id IN (:ids)`, { replacements: { ids } });
  return Object.fromEntries(rows.map((r) => [r.id, r]));
};

// POST /api/mercado-publico/licitaciones/:codigo/postular   { empresa, cotizacion_id | null }
// Se confirma a mano que el proceso se envió en Mercado Público (cotizar no basta)
const postular = handler(async (req, res) => {
  const l = await Licitacion.findByPk(req.params.codigo);
  if (!l) throw new ErrorNegocio("Licitación no encontrada", 404);
  const empresa = ["kenott", "tactics", "ambas"].includes(req.body?.empresa) ? req.body.empresa : null;
  if (!empresa) throw new ErrorNegocio("Indica qué empresa postuló");
  let cotizacion_id = Number(req.body?.cotizacion_id) || null;
  if (cotizacion_id) {
    const [[c]] = await sequelize.query(`SELECT id FROM cotizaciones WHERE id = :id AND UPPER(TRIM(id_solicitud)) = UPPER(:cod)`, { replacements: { id: cotizacion_id, cod: l.codigo } });
    if (!c) throw new ErrorNegocio("Esa cotización no es de este proceso");
  }
  // Sin cotización elegida: la de este proceso (de la empresa que postuló, la más reciente) para que se vea en Cotizaciones
  if (!cotizacion_id) {
    const [[c]] = await sequelize.query(`SELECT id FROM cotizaciones WHERE UPPER(TRIM(id_solicitud)) = UPPER(:cod) AND estado NOT IN ('borrador','espera_proveedor','rechazada','vencida')
      ORDER BY (empresa = :emp) DESC, "createdAt" DESC LIMIT 1`, { replacements: { cod: l.codigo, emp: empresa } });
    cotizacion_id = c?.id || null;
  }
  await l.update({ estado_interno: "postulada", descarte_auto: false, postulada_en: new Date(), postulada_por: firma(req), postulada_empresa: empresa, postulada_cotizacion_id: cotizacion_id, empresa_postula: empresa });
  const txt = `Postuló «${l.nombre}» (${l.codigo}) por ${empresa === "ambas" ? "Kenott y Tactics" : empresa === "tactics" ? "Tactics" : "Kenott"}`;
  await require("../services/encargos").actividad(req, txt, { tipo: "licitacion", ref: l.codigo });
  await require("../services/encargos").cerrarEncargos("licitacion", l.codigo, txt, req);
  res.json({ ok: true, data: l });
});

// POST /api/mercado-publico/licitaciones/:codigo/refrescar — vuelve a preguntar el cierre (segundo llamado)
const refrescar = handler(async (req, res) => {
  const l = await Licitacion.findByPk(req.params.codigo);
  if (!l) throw new ErrorNegocio("Proceso no encontrado", 404);
  await mp.refrescarCierre(l);
  const abierta = !l.fecha_cierre || new Date(l.fecha_cierre) >= new Date();
  res.json({ ok: true, data: { codigo: l.codigo, fecha_cierre: l.fecha_cierre, estado: l.estado, abierta } });
});

// DELETE /api/mercado-publico/licitaciones/:codigo/postular   -> vuelve a cotizada (o revisada si no tiene cotización)
const deshacerPostulacion = handler(async (req, res) => {
  const l = await Licitacion.findByPk(req.params.codigo);
  if (!l) throw new ErrorNegocio("Licitación no encontrada", 404);
  const [[c]] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM cotizaciones WHERE UPPER(TRIM(id_solicitud)) = UPPER(:cod) AND estado NOT IN ('rechazada','vencida')`, { replacements: { cod: l.codigo } });
  await l.update({ estado_interno: c.n ? "cotizada" : "revisada", postulada_en: null, postulada_por: null, postulada_empresa: null, postulada_cotizacion_id: null });
  res.json({ ok: true, data: l });
});

// GET /api/mercado-publico/licitaciones/:codigo
const detalle = handler(async (req, res) => {
  const l = await Licitacion.findByPk(req.params.codigo);
  if (!l) throw new ErrorNegocio("Licitación no encontrada", 404);
  // Si aún no tiene detalle, se pide en el momento (si Mercado Público no responde, se muestra lo que hay y el aviso)
  let aviso_mp = null;
  try { await mp.cargarDetalle(l); } catch (e) { aviso_mp = e.message; }
  const [cotizaciones] = await sequelize.query(`SELECT id, numero, empresa, estado, total, subtotal, costo_total, creado_por, "createdAt" AS fecha FROM cotizaciones
    WHERE UPPER(id_solicitud) = UPPER(:c) AND estado NOT IN ('rechazada','vencida') ORDER BY id`, { replacements: { c: l.codigo } });
  const postuladas = await cotizacionesPostuladas([l]);
  res.json({ ok: true, data: { ...l.get(), ficha: mp.fichaUrl(l), cotizaciones, cotizacion_postulada: postuladas[l.postulada_cotizacion_id] || null, aviso_mp, flete: await estimarFlete(l) } });
});

// Flete estimado para entregas en varios lugares: un recorrido desde Talca hasta la comuna más lejana (ida y vuelta)
// a $flete_km por km, más $flete_parada por cada lugar de entrega. Es una referencia para no ofertar bajo costo.
async function estimarFlete(l) {
  const { distanciaDe } = require("../services/zona");
  const lugares = (l.analisis?.lugares_entrega || []).filter((x) => x?.nombre);
  if (lugares.length < 2) return null;
  const params = await getParametros();
  const porKm = Number(params.flete_km) || 700, porParada = Number(params.flete_parada) || 5000;
  const base = distanciaDe(l);
  const kms = lugares.map((x) => distanciaDe({ comuna: x.comuna, lugar_entrega: x.direccion, unidad: x.nombre }) || base).filter(Boolean);
  const lejos = kms.length ? Math.max(...kms.map((d) => d.km)) : null;
  if (lejos == null) return { lugares: lugares.length, km: null, costo: lugares.length * porParada, detalle: `${lugares.length} lugares × $${porParada.toLocaleString("es-CL")} (sin distancia conocida: ajusta)` };
  const costo = Math.round(Math.max(lejos, 10) * 2 * porKm + lugares.length * porParada);
  return { lugares: lugares.length, km: lejos, costo, detalle: `${lugares.length} lugares de entrega · ~${lejos} km desde Talca ida y vuelta × $${porKm.toLocaleString("es-CL")}/km + $${porParada.toLocaleString("es-CL")} por entrega` };
}

// PUT /api/mercado-publico/licitaciones/:codigo   { estado_interno, nota, cotizacion_id }
const actualizar = handler(async (req, res) => {
  const l = await Licitacion.findByPk(req.params.codigo);
  if (!l) throw new ErrorNegocio("Licitación no encontrada", 404);
  const cambios = {};
  if (req.body.estado_interno) {
    if (!["nueva", "revisada", "descartada", "cotizada"].includes(req.body.estado_interno)) throw new ErrorNegocio("Estado inválido");
    cambios.estado_interno = req.body.estado_interno;
    cambios.descarte_auto = false; // desde ahora la decisión es de una persona
  }
  if ("nota" in req.body) cambios.nota = req.body.nota || null;
  if ("cotizacion_id" in req.body) cambios.cotizacion_id = req.body.cotizacion_id || null;
  // Ficha para postular (M29, M32)
  if ("empresa_postula" in req.body) cambios.empresa_postula = ["kenott", "tactics", "ambas"].includes(req.body.empresa_postula) ? req.body.empresa_postula : null;
  if ("presupuesto" in req.body) cambios.presupuesto = Number(req.body.presupuesto) > 0 ? Math.round(Number(req.body.presupuesto)) : null;
  if ("grupos" in req.body) cambios.grupos = (Array.isArray(req.body.grupos) ? req.body.grupos : [])
    .map((g) => ({ nombre: String(g.nombre || "").trim(), monto: Math.round(Number(g.monto) || 0), oferta: Math.round(Number(g.oferta) || 0) || null })).filter((g) => g.nombre);
  for (const c of ["lugar_entrega", "criterios"]) if (c in req.body) cambios[c] = String(req.body[c] || "").trim() || null;
  if ("checklist" in req.body) cambios.checklist = (Array.isArray(req.body.checklist) ? req.body.checklist : [])
    .map((x) => ({ doc: String(x.doc || "").trim(), listo: !!x.listo })).filter((x) => x.doc);
  if ("trabajo_etapa" in req.body) cambios.trabajo_etapa = ["trabajar", "participar"].includes(req.body.trabajo_etapa) ? req.body.trabajo_etapa : null;
  if ("reclamos_pago" in req.body) cambios.reclamos_pago = req.body.reclamos_pago === "" || req.body.reclamos_pago == null ? null : Math.max(0, Math.round(Number(req.body.reclamos_pago) || 0));
  if ("documentos" in req.body) cambios.documentos = (Array.isArray(req.body.documentos) ? req.body.documentos : [])
    .map((x) => ({ doc: String(x.doc || "").trim().slice(0, 200), tipo: ["administrativo", "tecnico", "economico"].includes(x.tipo) ? x.tipo : "administrativo",
      obligatorio: x.obligatorio !== false, inadmisible: !!x.inadmisible, origen: x.origen === "registro" ? "registro" : "subir", anexo: !!x.anexo,
      detalle: x.detalle ? String(x.detalle).slice(0, 500) : null, listo: !!x.listo, archivo: x.archivo || null, nota: x.nota ? String(x.nota).slice(0, 300) : null }))
    .filter((x) => x.doc);
  if ("preguntas" in req.body && Array.isArray(req.body.preguntas)) cambios.preguntas = req.body.preguntas.slice(0, 200);
  // Al elegir la empresa (o cambiar los documentos), se marcan solos los que la empresa ya tiene guardados
  if ("empresa_postula" in req.body || "documentos" in req.body) {
    cambios.documentos = await require("../services/fichaLicitacion").enlazarEmpresa(cambios.documentos || l.documentos || [], cambios.empresa_postula ?? l.empresa_postula);
  }
  const antes = l.estado_interno;
  await l.update(cambios);
  if (cambios.estado_interno && cambios.estado_interno !== antes) {
    const QUE = { descartada: "Descartó", revisada: "Marcó como revisada", cotizada: "Marcó como cotizada", nueva: "Volvió a nueva" };
    const txt = `${QUE[cambios.estado_interno] || cambios.estado_interno} la oportunidad «${l.nombre}» (${l.codigo})${cambios.nota ? ` · nota: ${cambios.nota}` : ""}`;
    await require("../services/encargos").actividad(req, txt, { tipo: "licitacion", ref: l.codigo });
    await require("../services/encargos").cerrarEncargos("licitacion", l.codigo, txt, req);
  }
  res.json({ ok: true, data: l });
});

// POST /api/mercado-publico/traer   { codigo }  -> trae un proceso por su ID y explica por qué no aparecía
const traer = handler(async (req, res) => {
  try {
    const r = await mp.traerPorCodigo(req.body?.codigo);
    res.json({ ok: true, data: { ...r, licitacion: { ...r.licitacion.get(), ficha: mp.fichaUrl(r.licitacion) } } });
  } catch (e) {
    if (e.status) throw new ErrorNegocio(e.message, e.status);
    throw e;
  }
});

// POST /api/mercado-publico/sincronizar   -> { id } (segundo plano)
const sincronizar = handler(async (req, res) => {
  if (!mp.ticketConfigurado()) throw new ErrorNegocio("Falta configurar MERCADOPUBLICO_TICKET en Render", 503);
  // No se repite si se revisó hace menos de 30 minutos (ahorra consultas a Mercado Público)
  const params = await getParametros();
  const hace = params.mp_ultima_sincronizacion ? (Date.now() - new Date(params.mp_ultima_sincronizacion).getTime()) / 60000 : Infinity;
  if (hace < 30 && !req.body?.forzar) return res.json({ ok: true, data: { reciente: true, hace_min: Math.round(hace) } });
  const { id } = trabajos.iniciar("mercado_publico", (avisar) => mp.sincronizar({ onProgreso: avisar }));
  res.status(202).json({ ok: true, data: { id } });
});

// GET /api/mercado-publico/trabajo/:id
const trabajo = handler(async (req, res) => {
  const t = trabajos.estado(req.params.id);
  if (!t) throw new ErrorNegocio("No encontré esa sincronización (el servidor pudo reiniciarse)", 404);
  res.json({ ok: true, data: t });
});

// --- Archivos de la ficha de licitación (bases, anexos, preguntas del foro, documentos de la oferta) ---
const ArchivoLicitacion = require("../models/ArchivoLicitacion");
const TIPOS_ARCHIVO = ["bases", "anexo", "preguntas", "oferta", "anterior"];

// GET /api/mercado-publico/licitaciones/:codigo/archivos
const listarArchivos = handler(async (req, res) => {
  const xs = await ArchivoLicitacion.findAll({ where: { codigo: req.params.codigo }, attributes: { exclude: ["datos"] }, order: [["id", "ASC"]] });
  res.json({ ok: true, data: xs });
});

// POST /api/mercado-publico/licitaciones/:codigo/archivos  (archivos[], tipo, leer=1)
// Guarda los archivos y, si son bases o preguntas, Claude los lee y llena la ficha
const subirArchivos = handler(async (req, res) => {
  const l = await Licitacion.findByPk(req.params.codigo);
  if (!l) throw new ErrorNegocio("Licitación no encontrada", 404);
  const tipo = TIPOS_ARCHIVO.includes(req.body.tipo) ? req.body.tipo : "bases";
  const files = req.files || [];
  if (!files.length) throw new ErrorNegocio("Adjunta al menos un archivo");
  const guardados = [];
  for (const f of files) guardados.push(await ArchivoLicitacion.create({ codigo: l.codigo, tipo, nombre_archivo: f.originalname.slice(0, 200), mime: f.mimetype || "application/octet-stream", bytes: f.size, datos: f.buffer, creado_por: firma(req) }));
  let leido = null;
  if (tipo === "anterior") {
    const ant = await require("../services/ia").analizarLlamadoAnterior(files, { usuario: firma(req), codigo: l.codigo });
    await l.update({ analisis: { ...(l.analisis || {}), es_segundo_llamado: true, llamado_anterior: { ...ant, archivos: files.map((f) => f.originalname), leido_en: new Date().toISOString() } } });
    leido = ant;
  } else if (["bases", "preguntas", "anexo"].includes(tipo) && req.body.leer !== "0") {
    leido = await require("../services/ia").analizarBases(files, { usuario: firma(req), codigo: l.codigo });
    await aplicarAnalisis(l, leido, files.map((f) => f.originalname), req);
  } else if (!l.trabajo_etapa) await l.update({ trabajo_etapa: "trabajar" });
  if (tipo === "anexo") await enlazarPlantillas(l);
  await require("../services/encargos").actividad(req, `Subió ${files.length} archivo(s) (${tipo}) a la ficha de la licitación «${l.nombre}» (${l.codigo})`, { tipo: "licitacion", ref: l.codigo });
  res.json({ ok: true, data: { licitacion: l, archivos: guardados.map((a) => ({ id: a.id, tipo: a.tipo, nombre_archivo: a.nombre_archivo })), leido: !!leido } });
});

async function aplicarAnalisis(l, a, nombres, req) {
  const { unirDocumentos, enlazarEmpresa } = require("../services/fichaLicitacion");
  const cambios = {};
  const previo = l.analisis || {};
  const lista = (x) => (Array.isArray(x) && x.length ? x : null);
  cambios.analisis = {
    resumen: a.resumen || previo.resumen || null,
    plazo_entrega: a.plazo_entrega || previo.plazo_entrega || null, vigencia_oferta: a.vigencia_oferta || previo.vigencia_oferta || null,
    forma_pago: a.forma_pago || previo.forma_pago || null, adjudicacion: a.adjudicacion || previo.adjudicacion || null,
    criterios: lista(a.criterios) || previo.criterios || [], garantias: lista(a.garantias) || previo.garantias || [],
    fechas: lista(a.fechas) || previo.fechas || [], alertas: lista(a.alertas) || previo.alertas || [],
    archivos: [...new Set([...(previo.archivos || []), ...nombres])], leido_en: new Date().toISOString(), leido_por: firma(req),
  };
  if (a.presupuesto > 0) cambios.presupuesto = Math.round(a.presupuesto * (a.presupuesto_neto ? 1.19 : 1));
  if (a.lugar_entrega && !l.lugar_entrega) cambios.lugar_entrega = String(a.lugar_entrega).slice(0, 255);
  if (lista(a.criterios)) cambios.criterios = a.criterios.map((c) => `${c.criterio}${c.peso != null ? ` ${c.peso}%` : ""}`).join(", ").slice(0, 2000);
  if (lista(a.grupos) && !(l.grupos || []).length) cambios.grupos = a.grupos.map((g) => ({ nombre: String(g.nombre).slice(0, 120), monto: Math.round(Number(g.monto) || 0) }));
  if (lista(a.documentos)) cambios.documentos = await enlazarEmpresa(unirDocumentos(l.documentos || [], a.documentos), l.empresa_postula);
  if (lista(a.preguntas)) cambios.preguntas = a.preguntas.slice(0, 200);
  if (!l.trabajo_etapa) cambios.trabajo_etapa = "trabajar";
  Object.assign(cambios.analisis, {
    es_segundo_llamado: a.es_segundo_llamado ?? previo.es_segundo_llamado ?? null, codigo_llamado_anterior: a.codigo_llamado_anterior || previo.codigo_llamado_anterior || null,
    lugares_entrega: lista(a.lugares_entrega) || previo.lugares_entrega || [], monto_tope: a.monto_tope || previo.monto_tope || null, monto_tope_neto: a.monto_tope_neto ?? previo.monto_tope_neto ?? null,
  });
  if (previo.llamado_anterior) cambios.analisis.llamado_anterior = previo.llamado_anterior;
  await l.update(cambios);
  await enlazarPlantillas(l);
}

// Los anexos del organismo (para rellenar) quedan como plantilla en su fila de documentos: Anexo 1 → "Anexo N°1 …"
async function enlazarPlantillas(l) {
  const { filaDeArchivo } = require("../services/fichaLicitacion");
  const docs = [...(l.documentos || [])];
  if (!docs.length) return;
  const anexos = await ArchivoLicitacion.findAll({ where: { codigo: l.codigo, tipo: "anexo" }, attributes: ["id", "nombre_archivo"], order: [["id", "ASC"]] });
  let cambio = false;
  for (const x of anexos) {
    const k = filaDeArchivo(docs, x.nombre_archivo);
    if (k < 0 || docs[k].plantilla?.id === x.id) continue;
    docs[k] = { ...docs[k], anexo: true, plantilla: { id: x.id, nombre: x.nombre_archivo } };
    cambio = true;
  }
  if (cambio) await l.update({ documentos: docs });
}

// POST /api/mercado-publico/archivos/:id/rellenar  { empresa? }  — completa el anexo con los datos de la empresa y la cotización
const rellenarAnexo = handler(async (req, res) => {
  const x = await ArchivoLicitacion.findByPk(req.params.id);
  if (!x) throw new ErrorNegocio("Archivo no encontrado", 404);
  const l = await Licitacion.findByPk(x.codigo);
  const empresa = ["kenott", "tactics"].includes(req.body?.empresa) ? req.body.empresa : l.empresa_postula;
  if (!["kenott", "tactics"].includes(empresa)) throw new ErrorNegocio("Primero elige la empresa que postula (Kenott o Tactics)");
  const r = await require("../services/anexos").rellenarAnexo({ archivo: x, l, empresa, usuario: firma(req) });
  const punto = x.nombre_archivo.lastIndexOf(".");
  const nombre = `${x.nombre_archivo.slice(0, punto).replace(/\s*\(\d+\)$/, "")}_${empresa.toUpperCase()}${x.nombre_archivo.slice(punto)}`.slice(0, 200);
  const nuevo = await ArchivoLicitacion.create({ codigo: l.codigo, tipo: "oferta", nombre_archivo: nombre, mime: x.mime, bytes: r.buffer.length, datos: r.buffer, creado_por: firma(req) });
  const { filaDeArchivo } = require("../services/fichaLicitacion");
  const docs = [...(l.documentos || [])];
  let k = docs.findIndex((d) => d.plantilla?.id === x.id);
  if (k < 0) k = filaDeArchivo(docs, x.nombre_archivo);
  const rep = (await require("../services/fichaLicitacion").datosParaAnexos(empresa)).representante || "el representante legal";
  const nota = `🤖 Rellenado con datos de ${empresa === "tactics" ? "Tactics" : "Kenott"}${r.cotizacion ? ` y la cotización N°${r.cotizacion}` : ""}${r.firmado ? ` · ✍ firmado con la firma de ${rep} (${firma(req)}, ${new Date().toLocaleString("es-CL", { timeZone: "America/Santiago" })})` : ""}`;
  if (k >= 0) {
    docs[k] = { ...docs[k], listo: true, archivo: { tipo: "ficha", id: nuevo.id, nombre }, nota,
      revision: (() => { const otros = r.faltantes.filter((f) => !/firma|timbre/i.test(f));
        if (otros.length) return { estado: "revisar", motivo: `Falta completar: ${otros.join("; ")}`, en: new Date().toISOString() };
        if (r.pide_avanzada) return { estado: "firmar", motivo: "Completo. Las bases piden firma electrónica avanzada: fírmalo con ella antes de subirlo", en: new Date().toISOString() };
        if (!r.firmado) return { estado: "firmar", motivo: "Completo: no se encontró dónde va la firma, fírmalo a mano", en: new Date().toISOString() };
        return { estado: "ok", motivo: `Completo y firmado por ${rep}: revísalo antes de subirlo`, en: new Date().toISOString() }; })() };
    await l.update({ documentos: docs });
  }
  await require("../services/encargos").actividad(req, `Rellenó${r.firmado ? " y firmó (firma de " + rep + ")" : ""} el anexo «${x.nombre_archivo}» de la licitación ${l.codigo}`, { tipo: "licitacion", ref: l.codigo });
  res.json({ ok: true, data: { archivo: { id: nuevo.id, nombre_archivo: nombre }, fila: k, rellenados: r.rellenados, faltantes: r.faltantes, firmado: r.firmado, pide_avanzada: r.pide_avanzada, representante: rep, cotizacion: r.cotizacion, datos_vacios: r.datos_vacios, documentos: docs } });
});

// Archivo de una fila (de la ficha o de la empresa) → { originalname, mimetype, buffer }
async function archivoDeFila(d) {
  if (!d.archivo) return null;
  if (d.archivo.tipo === "empresa") {
    const e = await require("../models/DocumentoEmpresa").findByPk(d.archivo.ids?.[0]);
    return e ? { originalname: e.nombre_archivo, mimetype: e.mime, buffer: e.datos, size: e.bytes } : null;
  }
  const a = await ArchivoLicitacion.findByPk(d.archivo.id);
  return a ? { originalname: a.nombre_archivo, mimetype: a.mime, buffer: a.datos, size: a.bytes } : null;
}

// POST /api/mercado-publico/licitaciones/:codigo/documentos/revisar  (archivos[], fila?)
// Sube uno o varios documentos de la oferta: el sistema dice a qué fila va cada uno y si está correcto (no los asigna: confirma la persona)
const revisarDocumentos = handler(async (req, res) => {
  const l = await Licitacion.findByPk(req.params.codigo);
  if (!l) throw new ErrorNegocio("Licitación no encontrada", 404);
  const files = req.files || [];
  if (!files.length) throw new ErrorNegocio("Adjunta al menos un archivo");
  const guardados = [];
  for (const f of files) guardados.push(await ArchivoLicitacion.create({ codigo: l.codigo, tipo: "oferta", nombre_archivo: f.originalname.slice(0, 200), mime: f.mimetype || "application/octet-stream", bytes: f.size, datos: f.buffer, creado_por: firma(req) }));
  const docs = l.documentos || [];
  const fila = req.body.fila != null && req.body.fila !== "" ? Number(req.body.fila) : null;
  let resultados = [];
  if (require("../services/ia").iaConfigurada()) {
    try { resultados = await require("../services/anexos").revisarDocumentos({ archivos: files, documentos: docs, empresa: l.empresa_postula === "ambas" ? null : l.empresa_postula, usuario: firma(req), codigo: l.codigo }); }
    catch (e) { console.error("revisar documentos:", e.message); }
  }
  const { filaDeArchivo } = require("../services/fichaLicitacion");
  const propuestas = guardados.map((g, i) => {
    const r = resultados.find((x) => x.archivo === i) || {};
    const sugerida = fila != null ? fila : r.fila != null && docs[r.fila] ? r.fila : filaDeArchivo(docs, g.nombre_archivo);
    const otraFila = fila != null && r.fila != null && r.fila !== fila && docs[r.fila];
    return { archivo: { id: g.id, nombre: g.nombre_archivo }, fila: sugerida >= 0 ? sugerida : null,
      revision: r.estado ? { estado: otraFila ? "revisar" : r.estado, motivo: otraFila ? `Parece ser «${docs[r.fila].doc}», no «${docs[fila].doc}». ${r.motivo}` : r.motivo, que_es: r.que_es, a_nombre_de: r.a_nombre_de || null, vence: r.vence || null, en: new Date().toISOString() } : null };
  });
  res.json({ ok: true, data: { propuestas } });
});

// POST /api/mercado-publico/licitaciones/:codigo/documentos/revisar-todos — revisa lo ya adjuntado (también los documentos de la empresa)
const revisarTodos = handler(async (req, res) => {
  const l = await Licitacion.findByPk(req.params.codigo);
  if (!l) throw new ErrorNegocio("Licitación no encontrada", 404);
  const docs = [...(l.documentos || [])];
  const conArchivo = docs.map((d, k) => ({ d, k })).filter(({ d }) => d.archivo).slice(0, 8);
  if (!conArchivo.length) throw new ErrorNegocio("Aún no hay documentos adjuntos para revisar");
  const files = [];
  for (const { d } of conArchivo) files.push((await archivoDeFila(d)) || { originalname: "(no encontrado)", buffer: Buffer.from(""), mimetype: "text/plain" });
  const r = await require("../services/anexos").revisarDocumentos({ archivos: files, documentos: docs, empresa: l.empresa_postula === "ambas" ? null : l.empresa_postula, usuario: firma(req), codigo: l.codigo });
  for (const [i, { k }] of conArchivo.entries()) {
    const x = r.find((y) => y.archivo === i);
    if (!x) continue;
    const otra = x.fila != null && x.fila !== k && docs[x.fila];
    docs[k] = { ...docs[k], revision: { estado: otra ? "revisar" : x.estado, motivo: otra ? `El archivo parece ser «${docs[x.fila].doc}», no «${docs[k].doc}». ${x.motivo}` : x.motivo, que_es: x.que_es, a_nombre_de: x.a_nombre_de || null, vence: x.vence || null, en: new Date().toISOString() } };
  }
  await l.update({ documentos: docs });
  res.json({ ok: true, data: { documentos: docs, revisados: conArchivo.length, total: docs.filter((d) => d.archivo).length } });
});

// GET /api/mercado-publico/licitaciones/:codigo/carpeta — ZIP con los documentos de la oferta, ordenados como la lista
const carpeta = handler(async (req, res) => {
  const l = await Licitacion.findByPk(req.params.codigo);
  if (!l) throw new ErrorNegocio("Licitación no encontrada", 404);
  const docs = l.documentos || [];
  const limpio = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 ._-]+/g, "").replace(/\s+/g, "_").slice(0, 60);
  const archiver = require("archiver");
  const zip = archiver("zip", { zlib: { level: 6 } });
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`Oferta_${l.codigo}_${(l.empresa_postula || "empresa").toUpperCase()}.zip`)}`);
  zip.pipe(res);
  const faltan = [], revisar = [];
  let n = 0;
  for (const d of docs) {
    if (d.origen === "registro") continue;
    const f = await archivoDeFila(d);
    if (!f) { if (d.obligatorio || d.inadmisible) faltan.push(d.doc); continue; }
    n++;
    zip.append(f.buffer, { name: `${String(n).padStart(2, "0")}_${limpio(d.doc)}.${String(f.originalname).split(".").pop().toLowerCase()}` });
    if (d.revision && d.revision.estado !== "ok") revisar.push(`${d.doc}: ${d.revision.motivo}`);
  }
  const del_registro = docs.filter((d) => d.origen === "registro").map((d) => d.doc);
  zip.append([`Oferta ${l.codigo} · ${l.nombre}`, `Empresa: ${l.empresa_postula || "sin elegir"} · armada ${new Date().toLocaleString("es-CL", { timeZone: "America/Santiago" })}`, "",
    `Documentos en esta carpeta: ${n}`, faltan.length ? `\nFALTAN (obligatorios):\n- ${faltan.join("\n- ")}` : "\nNo falta ningún obligatorio.",
    revisar.length ? `\nREVISAR ANTES DE SUBIR:\n- ${revisar.join("\n- ")}` : "", del_registro.length ? `\nLos toma del Registro de Proveedores (verificar vigentes):\n- ${del_registro.join("\n- ")}` : ""].join("\n"), { name: "00_LEEME.txt" });
  await zip.finalize();
});


// POST /api/mercado-publico/licitaciones/:codigo/analizar  — vuelve a leer las bases ya subidas
const reanalizar = handler(async (req, res) => {
  const l = await Licitacion.findByPk(req.params.codigo);
  if (!l) throw new ErrorNegocio("Licitación no encontrada", 404);
  const xs = await ArchivoLicitacion.findAll({ where: { codigo: l.codigo, tipo: ["bases", "preguntas", "anexo"] }, order: [["id", "ASC"]] });
  if (!xs.length) throw new ErrorNegocio("Primero sube las bases");
  const files = xs.map((x) => ({ originalname: x.nombre_archivo, mimetype: x.mime, buffer: x.datos, size: x.bytes }));
  const leido = await require("../services/ia").analizarBases(files, { usuario: firma(req), codigo: l.codigo });
  await aplicarAnalisis(l, leido, files.map((f) => f.originalname), req);
  res.json({ ok: true, data: l });
});

// GET /api/mercado-publico/archivos/:id  — descarga
const verArchivo = handler(async (req, res) => {
  const a = await ArchivoLicitacion.findByPk(req.params.id);
  if (!a) throw new ErrorNegocio("Archivo no encontrado", 404);
  res.setHeader("Content-Type", a.mime);
  res.setHeader("Content-Disposition", `${req.query.ver ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.nombre_archivo)}`);
  res.send(a.datos);
});

// DELETE /api/mercado-publico/archivos/:id
const borrarArchivo = handler(async (req, res) => {
  await ArchivoLicitacion.destroy({ where: { id: req.params.id } });
  res.json({ ok: true });
});

module.exports = { listarArchivos, subirArchivos, reanalizar, verArchivo, borrarArchivo, rellenarAnexo, revisarDocumentos, revisarTodos, carpeta,
  refrescar, listar, detalle, actualizar, sincronizar, trabajo, traer, postular, deshacerPostulacion };
