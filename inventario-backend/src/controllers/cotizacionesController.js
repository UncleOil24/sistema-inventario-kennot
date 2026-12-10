const { firma } = require("../middlewares/auth");
const { Op } = require("sequelize");
const sequelize = require("../../config/database");
const Cotizacion = require("../models/Cotizacion");
const Cliente = require("../models/Cliente");
const Producto = require("../models/Producto");
const Licitacion = require("../models/Licitacion");
const { asignarUnidadCliente } = require("../services/clientesMP");
const { limpiarTexto } = require("../services/textos");
const { handler, ErrorNegocio, calcularTotales } = require("../services/erp");
const { getParametros, precioVenta } = require("../services/parametros");
const { veCostos } = require("../middlewares/auth");
const { validarEmpresa, datosEmpresa } = require("../services/empresas");
const { excelCotizacion, pdfCotizacion, excelInterno, excelInternoSimple, idCotizacion } = require("../services/cotizacionFormato");
// borrador = "En ejecución" · espera_proveedor = "Esperando proveedor" · cotizacion = "Enviada" (sin respuesta aún)
const ESTADOS = ["borrador", "espera_proveedor", "cotizacion", "aceptada", "rechazada", "vencida"];
const EDITABLES = ["borrador", "espera_proveedor", "cotizacion"];
const PrecioProveedor = require("../models/PrecioProveedor");
const Proveedor = require("../models/Proveedor");
const ia = require("../services/ia");
const { recalcular, normProv, origenDe, registrar } = require("../services/precios");
const hoyISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
const sumarDias = (iso, dias) => {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + Number(dias))).toISOString().slice(0, 10);
};

// El rol "usuario" no ve costos, proveedores ni márgenes
const vista = (req) => (c) => {
  const j = typeof c.toJSON === "function" ? c.toJSON() : { ...c };
  j.id_cotizacion = j.anterior ? `${j.empresa === "tactics" ? "Tactics" : "Kenott"} N${j.numero} (anterior)` : idCotizacion(j);
  if (veCostos(req)) {
    // Margen solo de las líneas con costo conocido (las "no está en catálogo" no tienen compra todavía)
    const conCosto = (j.items || []).filter((i) => Number(i.costo) > 0);
    const venta = conCosto.length === (j.items || []).length ? Number(j.subtotal) : conCosto.reduce((s, i) => s + Number(i.precio) * Number(i.cantidad), 0);
    const costo = conCosto.length === (j.items || []).length ? Number(j.costo_total || 0) : conCosto.reduce((s, i) => s + costoLineaUnit(i) * Number(i.cantidad), 0);
    j.margen = Math.round(venta - costo);
    j.margen_pct = venta ? Math.round((j.margen / venta) * 100) : 0;
    j.lineas_sin_costo = (j.items || []).length - conCosto.length;
    return j;
  }
  delete j.costo_total;
  j.items = (j.items || []).map(({ costo, proveedor, ...resto }) => resto);
  return j;
};

// Correlativo de cada empresa: el mayor entre el último usado y su parámetro de "último N°", + 1.
// Las cotizaciones "anteriores" (antes de partir en N°100) no cuentan.
const siguienteNumero = async (t, empresa = "kenott") => {
  const params = await getParametros(t);
  const [[fila]] = await sequelize.query(
    `SELECT COALESCE(MAX(CASE WHEN numero ~ '^[0-9]+$' THEN numero::int END), 0) AS max FROM cotizaciones WHERE empresa = :empresa AND anterior = false`,
    { transaction: t, replacements: { empresa } }
  );
  const n = Math.max(Number(fila.max) || 0, Number(datosEmpresa(empresa, params).ultimo_numero) || 0) + 1;
  return String(n).padStart(3, "0");
};

// Las cotizaciones abiertas cuya validez ya pasó quedan como "vencida"
const marcarVencidas = () => Cotizacion.update(
  { estado: "vencida", motivo_estado: "Venció su validez" },
  { where: { estado: "cotizacion", fecha_validez: { [Op.lt]: hoyISO() } } }
);

// Arma los items. Cada línea queda en uno de tres casos (M20):
//   mismo   → producto del catálogo; precio convenio o particular
//   similar → se cotiza con un producto parecido nuestro (nota interna con el producto usado)
//   nuevo   → no está en catálogo: va la descripción del cliente y el precio se llena a mano
// Lo que se imprime es la descripción del cliente cuando existe; el producto nuestro solo se ve en la vista interna.
// El precio de venta se calcula por tipo de cliente salvo que venga corregido a mano.
// Si una línea ya existía en la cotización, conserva su costo (no cambia el margen).
const CASOS = ["mismo", "similar", "nuevo"];
// Costo de una línea por unidad: su costo más el de sus componentes
const costoLineaUnit = (i) => Number(i.costo || 0) + (i.componentes || []).reduce((s, c) => s + Number(c.costo || 0) * Number(c.por_unidad || 0), 0);
const costoCotizacion = (items) => (items || []).reduce((s, i) => s + costoLineaUnit(i) * Number(i.cantidad || 0), 0);

const armarItems = async (itemsBody, tipo, anteriores, t) => {
  if (!Array.isArray(itemsBody) || itemsBody.length === 0) throw new ErrorNegocio("Debe incluir al menos una línea");
  const params = await getParametros(t);
  const ids = [...itemsBody.map((i) => Number(i.producto_id ?? i.id)), ...itemsBody.flatMap((i) => (Array.isArray(i.componentes) ? i.componentes : []).map((c) => Number(c.producto_id)))].filter(Boolean);
  const productos = ids.length ? await Producto.findAll({ where: { id: ids }, transaction: t }) : [];
  const mapa = new Map(productos.map((p) => [p.id, p]));
  const previos = new Map((anteriores || []).map((i) => [i.producto_id ? `p${i.producto_id}` : `c${i.clave}`, i]));
  // Componentes de una línea (ej. bisagras de una puerta): no se imprimen ni cambian el precio; su costo suma a la línea
  // y en la venta pasan a líneas para comprar. por_unidad = cuántos van por cada unidad de la línea.
  const componentesDe = (b, previo) => (Array.isArray(b.componentes) ? b.componentes : []).map((c) => {
    const p = mapa.get(Number(c.producto_id));
    const por = Number(c.por_unidad);
    if (!p || !(por > 0)) return null;
    const ant = (previo?.componentes || []).find((x) => Number(x.producto_id) === p.id);
    const costo = c.costo !== undefined && c.costo !== null && c.costo !== "" ? Number(c.costo) : ant ? Number(ant.costo) : Number(p.precio_compra) || 0;
    return { producto_id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, por_unidad: por, costo, proveedor: ant?.proveedor ?? p.proveedor ?? null };
  }).filter(Boolean);
  return itemsBody.map((b, idx) => {
    const producto_id = Number(b.producto_id ?? b.id) || null;
    const cantidad = Number(b.cantidad);
    if (!(cantidad > 0)) throw new ErrorNegocio(`Cantidad inválida en la línea ${idx + 1}`);
    const precioDado = b.precio === "" || b.precio == null ? null : Number(b.precio);
    if (precioDado !== null && !(precioDado >= 0)) throw new ErrorNegocio(`Precio inválido en la línea ${idx + 1}`);
    const desc = limpiarTexto(b.descripcion_cliente || "") || null; // sin la cantidad pegada ni signos raros
    const comun = {
      cantidad,
      grupo: b.grupo !== undefined ? (String(b.grupo || "").trim() || null) : null, // grupo del presupuesto (M27)
      nota_interna: String(b.nota_interna || "").trim() || null,
      // Conversión de unidades a envases (ej. 2.000 un = 2 cajas de 1.000): "convertido" guarda la cantidad pedida,
      // "sin_conversion" que ya se revisó y la cantidad está bien
      envase: b.envase && typeof b.envase === "object" ? { convertido: Number(b.envase.convertido) || null, sin_conversion: !!b.envase.sin_conversion } : null,
    };
    if (!producto_id) {
      // No está en catálogo (rojo): descripción del cliente y precio a mano
      if (!desc) throw new ErrorNegocio(`La línea ${idx + 1} no tiene producto ni descripción del cliente`);
      return {
        ...comun, producto_id: null, clave: String(b.clave || `n${Date.now()}${idx}`), codigo: null,
        nombre: desc, descripcion_cliente: desc, unidad: String(b.unidad || "UNIDAD").toUpperCase(),
        precio: precioDado ?? 0, costo: Number(b.costo) || 0, proveedor: null, fecha_precio: null, caso: "nuevo",
      ...(() => { const c = componentesDe(b, previos.get(`c${b.clave}`)); return c.length ? { componentes: c } : {}; })(),
      };
    }
    const p = mapa.get(producto_id);
    if (!p) throw new ErrorNegocio(`Producto ${producto_id} no existe`, 404);
    const previo = previos.get(`p${p.id}`);
    const costo = previo && previo.costo !== undefined ? Number(previo.costo) : Number(p.precio_compra) || 0;
    const caso = CASOS.includes(b.caso) && b.caso !== "nuevo" ? b.caso : "mismo";
    return {
      ...comun,
      producto_id: p.id,
      // Clave de la línea: el mismo producto puede ir en varias líneas (ej. tinetas de distintos colores)
      ...(b.clave ? { clave: String(b.clave).slice(0, 40) } : {}),
      codigo: p.codigo,
      nombre: p.nombre,
      descripcion_cliente: desc,
      unidad: p.unidad,
      precio: precioDado ?? precioVenta(costo, tipo, params),
      costo,
      proveedor: previo?.proveedor ?? p.proveedor ?? null,
      fecha_precio: previo?.fecha_precio ?? p.fecha_precio ?? null,
      caso,
      // Similar: nota interna con el producto usado
      nota_interna: comun.nota_interna || (caso === "similar" ? `Cotizado con similar: ${p.nombre}` : null),
      ...(() => { const c = componentesDe(b, previo); return c.length ? { componentes: c } : {}; })(),
    };
  });
};

// Presupuesto de la licitación: { total, grupos: [{ nombre, monto }] } (montos con IVA)
const limpiarPresupuesto = (p) => {
  if (!p) return null;
  const grupos = (Array.isArray(p.grupos) ? p.grupos : [])
    .map((g) => ({ nombre: String(g.nombre || "").trim(), monto: Math.round(Number(g.monto) || 0) }))
    .filter((g) => g.nombre);
  const total = Math.round(Number(p.total) || 0);
  // Descuento interno aplicado para cuadrar al presupuesto (queda anotado; no se imprime)
  const ajuste = p.ajuste && Number(p.ajuste.pct) > 0 ? { tipo: "cuadrar", pct: Math.round(Number(p.ajuste.pct) * 10) / 10, fecha: String(p.ajuste.fecha || "").slice(0, 10) } : null;
  return total || grupos.length ? { total: total || null, grupos, ...(ajuste ? { ajuste } : {}) } : null;
};

// Postulación doble (M32, art. 60). Decisión de gerencia (5-nov-2026): Kenott y Tactics tienen representantes
// distintos y son empresas distintas, así que pueden postular las dos al mismo proceso (licitación o Compra Ágil).
// Ya no se bloquea: solo queda registrado en la licitación que postulan "ambas".
const esSolicitudMP = (id) => /^\d+-\d+-[A-Z][A-Z0-9]{1,5}$/i.test(String(id || "").trim());
const revisarPostulacion = async ({ id_solicitud, empresa, id, forzar }, t) => {
  if (!esSolicitudMP(id_solicitud)) return;
  const otra = await Cotizacion.findOne({
    where: { id_solicitud: { [Op.iLike]: String(id_solicitud).trim() }, empresa: { [Op.ne]: empresa }, estado: { [Op.notIn]: ["rechazada", "vencida"] }, ...(id ? { id: { [Op.ne]: id } } : {}) },
    transaction: t,
  });
  if (otra && !forzar && process.env.AVISO_ART60 === "1") {
    throw new ErrorNegocio(`Ya hay una cotización de ${otra.empresa === "tactics" ? "Tactics" : "Kenott"} (N${otra.numero}) para el proceso ${id_solicitud}. Si las dos empresas postulan al mismo proceso, el art. 60 del reglamento de compras públicas puede dejar inadmisibles ambas ofertas (empresas relacionadas). ¿Guardar igual?`, 409);
  }
};
// POST /api/cotizaciones/:id/postular   { empresa? }
// Marca como postulada en Mercado Público el proceso de esta cotización (por su ID de solicitud).
// Si el proceso no está en Merc. Público, se trae por su código; si Mercado Público no responde, se crea con los datos de la cotización.
const postularCotizacion = handler(async (req, res) => {
  const c = await Cotizacion.findByPk(req.params.id);
  if (!c) throw new ErrorNegocio("Cotización no encontrada", 404);
  const codigo = String(c.id_solicitud || "").trim().toUpperCase();
  if (!/^\d+-\d+-[A-Z0-9]+$/.test(codigo)) throw new ErrorNegocio("Esta cotización no tiene un ID de Mercado Público (ej. 3287-537-COT26). Escríbelo en la cotización y vuelve a intentar");
  let l = await Licitacion.findByPk(codigo);
  let origen = "existia";
  if (!l) {
    try { l = (await require("../services/mercadoPublico").traerPorCodigo(codigo)).licitacion; origen = "traida"; }
    catch (e) { console.error("postular: traer", codigo, e.message); }
  }
  if (!l) {
    l = await Licitacion.create({
      codigo, nombre: c.nombre_cotizacion || `Proceso ${codigo}`, organismo: c.cliente || null, manual: true,
      fuente: /-COT\d*$/.test(codigo) ? "compra_agil" : "licitacion", detalle_cargado: false, estado_interno: "revisada",
    });
    origen = "creada";
  }
  const [emps] = await sequelize.query(`SELECT DISTINCT empresa FROM cotizaciones WHERE UPPER(TRIM(id_solicitud)) = :codigo AND estado NOT IN ('rechazada','vencida','borrador')`, { replacements: { codigo } });
  const empresa = ["kenott", "tactics", "ambas"].includes(req.body?.empresa) ? req.body.empresa
    : emps.length > 1 && emps.some((e) => e.empresa !== c.empresa) ? "ambas" : c.empresa;
  await l.update({ estado_interno: "postulada", descarte_auto: false, manual: true, postulada_en: new Date(), postulada_por: firma(req), postulada_empresa: empresa, postulada_cotizacion_id: c.id, empresa_postula: empresa });
  res.json({ ok: true, data: { codigo, origen, empresa } });
});

// El nombre no repite el ID del proceso (ya va en su recuadro): "Compra Ágil 2440-2281-COT26 – Materiales..." -> "Materiales..."
const sinIdEnNombre = (nombre, id) => {
  if (!nombre || !id) return nombre;
  const esc = String(id).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(nombre).replace(new RegExp(`^\\s*(compra\\s+[áa]gil|licitaci[óo]n)?\\s*${esc}\\s*[–—-]?\\s*`, "i"), "").trim() || nombre;
};
// Anota en la licitación qué empresa postula (o "ambas")
const anotarPostulacion = async (id_solicitud, t) => {
  if (!esSolicitudMP(id_solicitud)) return;
  const l = await Licitacion.findByPk(String(id_solicitud).trim().toUpperCase(), { transaction: t }) || await Licitacion.findOne({ where: { codigo: { [Op.iLike]: String(id_solicitud).trim() } }, transaction: t });
  if (!l) return;
  const [rows] = await sequelize.query(`SELECT DISTINCT empresa FROM cotizaciones WHERE id_solicitud ILIKE :id AND estado NOT IN ('rechazada','vencida')`, { replacements: { id: String(id_solicitud).trim() }, transaction: t });
  const empresas = rows.map((r) => r.empresa);
  const empresa_postula = empresas.length > 1 ? "ambas" : empresas[0] || l.empresa_postula;
  await l.update({ empresa_postula, ...(l.estado_interno === "nueva" || l.estado_interno === "revisada" ? { estado_interno: "cotizada" } : {}) }, { transaction: t });
};

// El código del cliente va como ID solo si es un código de cliente (P-002, 3385…), nunca el ID de un proceso
// de Mercado Público (ej. "434-818-COT26"): ese es de otra cotización y confundiría la postulación.
const esCodigoProceso = (x) => /^\d+-\d+-[A-Z0-9]+$/i.test(String(x || "").trim());
const idDeCliente = (codigo) => (codigo && codigo !== "P-001" && !esCodigoProceso(codigo) ? codigo : null);
const datosCliente = async (body, t) => {
  if (body.cliente_id) {
    const c = await Cliente.findByPk(body.cliente_id, { transaction: t });
    if (!c) throw new ErrorNegocio("Cliente no encontrado", 404);
    // Cliente general: el nombre se escribe solo para este documento
    const nombre = c.codigo === "P-001" && String(body.cliente || "").trim() && body.cliente !== c.nombre ? String(body.cliente).trim() : c.nombre;
    return { cliente_id: c.id, cliente: nombre, codigo_cliente: c.codigo, tipo_precio: body.tipo_precio || c.tipo || "convenio" };
  }
  return { cliente_id: null, cliente: body.cliente || null, codigo_cliente: null, tipo_precio: body.tipo_precio || "convenio" };
};

// Cotizaciones abiertas a las que hay que llamar: la próxima fecha de contacto llegó, o no se ha
// hablado con el cliente en `dias_seguimiento` días desde que se envió (o desde el último contacto).
const wherePorSeguir = async () => {
  const params = await getParametros();
  const dias = Number(params.dias_seguimiento) || 5;
  const hoy = hoyISO();
  const limite = sumarDias(hoy, -dias);
  return {
    estado: "cotizacion",
    [Op.or]: [
      { proximo_contacto: { [Op.lte]: hoy } },
      { proximo_contacto: null, [Op.and]: [sequelize.where(sequelize.fn("COALESCE", sequelize.col("ultimo_contacto"), sequelize.col("fecha")), { [Op.lte]: limite })] },
    ],
  };
};

// GET /api/cotizaciones?estado=&busqueda=&seguimiento=1
const getCotizaciones = handler(async (req, res) => {
  await marcarVencidas();
  const { estado, busqueda } = req.query;
  const where = req.query.seguimiento === "1" ? await wherePorSeguir() : {};
  if (estado === "enviadas") where.estado = ["cotizacion", "aceptada", "rechazada", "vencida"];
  else if (estado) where.estado = estado;
  if (req.query.empresa) where.empresa = req.query.empresa;
  if (busqueda) where[Op.or] = ["numero", "cliente", "nombre_cotizacion", "id_solicitud"].map((c) => ({ [c]: { [Op.iLike]: `%${busqueda}%` } }));
  const data = await Cotizacion.findAll({ where, order: [["anterior", "ASC"], ["createdAt", "DESC"]] });
  // Las que se postularon en Mercado Público (confirmado a mano en Licitaciones)
  const ids = data.map((c) => c.id);
  // Marcada desde Merc. Público o desde Cotizaciones: la cotización elegida, o la de la empresa que postuló (o "ambas") del mismo proceso
  const [pos] = ids.length ? await sequelize.query(`SELECT c.id, l.codigo, l.postulada_en FROM cotizaciones c JOIN licitaciones l ON UPPER(TRIM(c.id_solicitud)) = l.codigo
    WHERE c.id IN (:ids) AND l.estado_interno = 'postulada' AND (l.postulada_cotizacion_id = c.id OR (l.postulada_cotizacion_id IS NULL OR l.postulada_empresa = 'ambas') AND l.postulada_empresa IN (c.empresa, 'ambas'))`, { replacements: { ids } }) : [[]];
  const porId = Object.fromEntries(pos.map((p) => [p.id, { codigo: p.codigo, fecha: p.postulada_en }]));
  res.json({ ok: true, data: data.map((c) => ({ ...vista(req)(c), postulada: porId[c.id] || null })) });
});

// GET /api/cotizaciones/:id
const getCotizacion = handler(async (req, res) => {
  const cot = await Cotizacion.findByPk(req.params.id);
  if (!cot) throw new ErrorNegocio("Cotización no encontrada", 404);
  res.json({ ok: true, data: vista(req)(cot) });
});

// POST /api/cotizaciones
// { cliente_id | cliente, tipo_precio, nombre_cotizacion, validez_dias, estado: borrador|cotizacion, notas,
//   items: [{ producto_id, cantidad, precio?, descripcion_cliente? }] }
const crearCotizacion = handler(async (req, res) => {
  const b = req.body || {};
  const cot = await sequelize.transaction(async (t) => {
    const { codigo_cliente, ...cliente } = await datosCliente(b, t);
    const items = await armarItems(b.items, cliente.tipo_precio, null, t);
    const params = await getParametros(t);
    const fecha = hoyISO();
    const validez = Number(b.validez_dias) || Number(params.validez_cotizacion_dias) || 30;
    const empresa = validarEmpresa(b.empresa);
    const idSol = String(b.id_solicitud || "").trim() || idDeCliente(codigo_cliente);
    await revisarPostulacion({ id_solicitud: idSol, empresa, forzar: b.forzar }, t);
    const numero = await siguienteNumero(t, empresa);
    const nueva = await Cotizacion.create({
      numero, empresa, ...cliente,
      // ID impreso: el de la solicitud (licitación / compra ágil) o, si no hay, el del cliente
      id_solicitud: idSol,
      presupuesto: limpiarPresupuesto(b.presupuesto),
      lugar_entrega: String(b.lugar_entrega || "").trim() || null,
      plazo_entrega: String(b.plazo_entrega || "").trim() || params.plazo_entrega || null,
      nombre_cotizacion: sinIdEnNombre(b.nombre_cotizacion, b.id_solicitud) || null, // se imprime como "Descripción" (Kenott) o "Proyecto" (Tactics)
      fecha, validez_dias: validez, fecha_validez: sumarDias(fecha, validez),
      estado: EDITABLES.includes(b.estado) ? b.estado : "cotizacion",
      notas: b.notas || null,
      archivo_cliente: b.archivo_cliente || null,
      items, ...calcularTotales(items),
      costo_total: costoCotizacion(items),
      creado_por: firma(req),
    }, { transaction: t });
    await anotarPostulacion(idSol, t);
    // El cliente toma como ID su unidad de compra de Mercado Público (si tenía un ID automático)
    const unidad = await asignarUnidadCliente(nueva.cliente_id, idSol, t);
    if (unidad) await nueva.reload({ transaction: t });
    return nueva;
  });
  await require("../services/encargos").actividad(req, `Creó la cotización N° ${cot.numero} · ${cot.cliente || ""}${cot.id_solicitud ? ` · ID ${cot.id_solicitud}` : ""}`, { tipo: "cotizacion", ref: cot.numero });
  res.status(201).json({ ok: true, data: vista(req)(cot) });
});

// PUT /api/cotizaciones/:id   (solo borrador o cotización abierta)
const actualizarCotizacion = handler(async (req, res) => {
  const b = req.body || {};
  const cot = await sequelize.transaction(async (t) => {
    const c = await Cotizacion.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!c) throw new ErrorNegocio("Cotización no encontrada", 404);
    if (!EDITABLES.includes(c.estado)) throw new ErrorNegocio(`No se puede editar una cotización ${c.estado}`);
    const cambios = {};
    if ("cliente_id" in b || "cliente" in b || "tipo_precio" in b) {
      const { codigo_cliente, ...cli } = await datosCliente({ cliente_id: c.cliente_id, cliente: c.cliente, ...b }, t);
      Object.assign(cambios, cli);
      // Si cambia el cliente y no se indicó otro ID, toma el del cliente nuevo
      if (cli.cliente_id !== c.cliente_id && !("id_solicitud" in b) && idDeCliente(codigo_cliente)) cambios.id_solicitud = idDeCliente(codigo_cliente);
    }
    if (b.id_solicitud !== undefined) cambios.id_solicitud = String(b.id_solicitud || "").trim() || null;
    if (b.plazo_entrega !== undefined) cambios.plazo_entrega = String(b.plazo_entrega || "").trim() || null;
    if (b.presupuesto !== undefined) cambios.presupuesto = limpiarPresupuesto(b.presupuesto);
    if (b.lugar_entrega !== undefined) cambios.lugar_entrega = String(b.lugar_entrega || "").trim() || null;
    if (b.items) {
      const items = await armarItems(b.items, cambios.tipo_precio || c.tipo_precio, b.actualizar_costos ? null : c.items, t);
      Object.assign(cambios, { items, ...calcularTotales(items), costo_total: costoCotizacion(items) });
      // Cotización ya enviada: si cambia el producto enlazado de una línea, queda anotado (y gerencia recibe un aviso)
      if (c.estado === "cotizacion") {
        const desc = (i) => String(i.descripcion_cliente || i.nombre || "").trim().toLowerCase();
        const previas = new Map((c.items || []).map((i) => [desc(i), i]));
        req._cambiosProducto = items.map((i) => { const a = previas.get(desc(i)); return a && Number(a.producto_id || 0) !== Number(i.producto_id || 0) ? `«${a.nombre || "sin producto"}» → «${i.nombre}»` : null; }).filter(Boolean);
      }
    }
    if (b.nombre_cotizacion !== undefined) cambios.nombre_cotizacion = sinIdEnNombre(b.nombre_cotizacion, b.id_solicitud !== undefined ? b.id_solicitud : c.id_solicitud);
    if (b.notas !== undefined) cambios.notas = b.notas;
    if (b.validez_dias) {
      cambios.validez_dias = Number(b.validez_dias);
      cambios.fecha_validez = sumarDias(c.fecha || hoyISO(), b.validez_dias);
    }
    if (b.estado && EDITABLES.includes(b.estado)) {
      cambios.estado = b.estado;
      // Al enviarla (finalizar) empieza a correr su validez desde hoy
      if (b.estado === "cotizacion" && c.estado !== "cotizacion") {
        cambios.fecha = hoyISO();
        cambios.fecha_validez = sumarDias(hoyISO(), cambios.validez_dias || c.validez_dias || 30);
      }
    }
    // Cambiar de empresa le da el número siguiente de la otra empresa
    if (b.empresa && validarEmpresa(b.empresa) !== c.empresa) {
      if (c.anterior) throw new ErrorNegocio("Una cotización anterior no se puede cambiar de empresa");
      cambios.empresa = validarEmpresa(b.empresa);
      cambios.numero = await siguienteNumero(t, cambios.empresa);
      if ((c.nombre_cotizacion || "") === `Cotización ${c.numero}`) cambios.nombre_cotizacion = `Cotización ${cambios.numero}`;
    }
    await revisarPostulacion({ id_solicitud: cambios.id_solicitud !== undefined ? cambios.id_solicitud : c.id_solicitud, empresa: cambios.empresa || c.empresa, id: c.id, forzar: b.forzar }, t);
    const solAnterior = c.id_solicitud;
    await c.update(cambios, { transaction: t });
    await anotarPostulacion(c.id_solicitud, t);
    await asignarUnidadCliente(c.cliente_id, c.id_solicitud, t);
    if (solAnterior && solAnterior !== c.id_solicitud) await anotarPostulacion(solAnterior, t);
    return c;
  });
  if (req._cambiosProducto?.length) {
    const txt = `Cambió ${req._cambiosProducto.length} producto(s) en la cotización N° ${cot.numero} (${cot.cliente || ""}): ${req._cambiosProducto.slice(0, 5).join("; ")}`;
    const enc = require("../services/encargos");
    await enc.actividad(req, txt, { tipo: "cotizacion", ref: cot.numero });
    await enc.avisarGerencia(req, { tipo: "cotizacion", ref: cot.id, referencia: `Cotización N° ${cot.numero} · ${cot.cliente || ""}`, texto: txt });
  }
  res.json({ ok: true, data: vista(req)(cot) });
});

// POST /api/cotizaciones/:id/estado   { estado: cotizacion|rechazada|vencida|borrador, motivo }
// "aceptada" se marca solo al convertirla en venta.
const cambiarEstado = handler(async (req, res) => {
  const { estado, motivo } = req.body || {};
  if (!ESTADOS.includes(estado) || estado === "aceptada") throw new ErrorNegocio("Estado inválido. Para aceptarla, conviértela en venta.");
  const cot = await Cotizacion.findByPk(req.params.id);
  if (!cot) throw new ErrorNegocio("Cotización no encontrada", 404);
  if (cot.estado === "aceptada") throw new ErrorNegocio("La cotización ya es una venta. Anula la venta para reabrirla.");
  const cambios = { estado, motivo_estado: motivo || null };
  // Reabrir una vencida le da una nueva validez desde hoy
  if (estado === "cotizacion" && cot.estado === "vencida") cambios.fecha_validez = sumarDias(hoyISO(), cot.validez_dias || 30);
  await cot.update(cambios);
  { const QUE = { rechazada: "Marcó Perdida", vencida: "Marcó vencida", cotizacion: "Reabrió", borrador: "Volvió a borrador" };
    const txt = `${QUE[estado] || estado} la cotización N° ${cot.numero} · ${cot.cliente || ""}${motivo ? ` · ${motivo}` : ""}`;
    await require("../services/encargos").actividad(req, txt, { tipo: "cotizacion", ref: cot.numero });
    await require("../services/encargos").cerrarEncargos("cotizacion", cot.id, txt, req); }
  res.json({ ok: true, data: vista(req)(cot) });
});

// POST /api/cotizaciones/:id/seguimiento   { nota, proximo_contacto (AAAA-MM-DD) | dias }
// Registra que se habló con el cliente y cuándo volver a llamar.
const registrarSeguimiento = handler(async (req, res) => {
  const cot = await Cotizacion.findByPk(req.params.id);
  if (!cot) throw new ErrorNegocio("Cotización no encontrada", 404);
  if (cot.estado !== "cotizacion") throw new ErrorNegocio("Solo se hace seguimiento a cotizaciones abiertas");
  const params = await getParametros();
  const hoy = hoyISO();
  const proximo = req.body?.proximo_contacto
    || (req.body?.dias === 0 || req.body?.dias === "0" ? null : sumarDias(hoy, Number(req.body?.dias) || Number(params.dias_seguimiento) || 5));
  const historial = [...(cot.seguimientos || []), { fecha: new Date().toISOString(), nota: req.body?.nota || "", usuario: firma(req), proximo }];
  await cot.update({ seguimientos: historial, ultimo_contacto: hoy, proximo_contacto: proximo });
  { const txt = `Hizo seguimiento a la cotización N° ${cot.numero} · ${cot.cliente || ""}${req.body?.nota ? `: ${req.body.nota}` : ""}`;
    await require("../services/encargos").actividad(req, txt, { tipo: "cotizacion", ref: cot.numero });
    await require("../services/encargos").cerrarEncargos("cotizacion", cot.id, txt, req); }
  res.json({ ok: true, data: vista(req)(cot) });
});

// GET /api/cotizaciones/por-seguir/cantidad
const cantidadPorSeguir = handler(async (req, res) => {
  await marcarVencidas();
  res.json({ ok: true, data: { cantidad: await Cotizacion.count({ where: await wherePorSeguir() }) } });
});

// DELETE /api/cotizaciones/:id
const eliminarCotizacion = handler(async (req, res) => {
  const cot = await Cotizacion.findByPk(req.params.id);
  if (!cot) throw new ErrorNegocio("Cotización no encontrada", 404);
  if (cot.estado === "aceptada") throw new ErrorNegocio("No se puede borrar una cotización convertida en venta");
  await cot.destroy();
  res.json({ ok: true, message: "Cotización eliminada" });
});

// GET /api/cotizaciones/:id/pedido-proveedor
// Excel para pedir precio a proveedores: las líneas sin costo, con lo que pidió el cliente (sin precios nuestros)
// Especialidad de una línea para separar el pedido por rubro (pinturas, eléctrico...): la categoría del producto
// del catálogo; si no tiene (o es genérica), se deduce de la descripción
const ESPECIALIDADES = [
  ["PINTURAS", /PINTURA|ESMALTE|LATEX|L[AÁ]TEX|BARNIZ|DILUYENTE|AGUARRAS|BROCHA|RODILLO|ANTICORROSIVO|SELLADOR|IMPERMEABILIZ|MASILLA|LIJA/],
  ["ELÉCTRICO", /CABLE|ENCHUFE|INTERRUPTOR|AMPOLLETA|\bLED\b|TABLERO|AUTOM[AÁ]TICO|EL[EÉ]CTRIC|CANALETA|CONDUIT|ALARGADOR|ZAPATILLA|FOCO|PORTALAMPARA|DIFERENCIAL|EVA\b|THHN|NYA|RISER/],
  ["GASFITERÍA", /PVC|CODO|COPLA|\bTEE\b|LLAVE DE PASO|GRIFER|FLEXIBLE|SIF[OÓ]N|GASFITER|TERMOFUSI|CA[NÑ]ER[IÍ]A|DESAG[UÜ]E|ESTANQUE|WC|LAVAMANOS|TEFL[OÓ]N/],
  ["CONSTRUCCIÓN", /CEMENTO|FIERRO|ARENA|GRAVA|RIPIO|LADRILLO|HORMIG[OÓ]N|YESO|VOLCANITA|PLANCHA|MADERA|PINO|TERCIADO|OSB|ZINC|CER[AÁ]MIC|ADHESIVO|MORTERO|MALLA|PERFIL|CLAVO|ALAMBRE/],
  ["HERRAMIENTAS", /BROCA|DISCO|ALICATE|MARTILLO|DESTORNILLADOR|HERRAMIENTA|SIERRA|HUINCHA|TALADRO|ESMERIL|NIVEL|LLANA|PALA|CARRETILLA|ESCALERA|SERRUCHO|FORMON|LLAVE (PUNTA|CORONA|FRANCESA|STILSON)/],
  ["FIJACIONES", /TORNILLO|PERNO|TARUGO|ROSCALATA|FIJACI|TUERCA|GOLILLA|REMACHE|ANCLAJE|BISAGRA|CANDADO|CERRADURA|PICAPORTE/],
  ["EPP", /GUANTE|CASCO|LENTE|ZAPATO|MASCARILLA|\bEPP\b|CHALECO|ARN[EÉ]S|PROTECTOR|OVEROL|BOTA/],
  ["ASEO", /DETERGENTE|CLORO|ESCOBA|LIMPIA|ASEO|PAPEL|BOLSA|TRAPERO|DESINFECT|JAB[OÓ]N|PALA DE BASURA|BASURERO/],
];
const GENERICAS = /^(GENERAL|POR CLASIFICAR|OTROS?|VARIOS|FERRETER[IÍ]A( GENERAL)?)$/i;
const especialidadDe = (texto, categoria) => {
  if (categoria && !GENERICAS.test(String(categoria).trim())) return String(categoria).trim().toUpperCase();
  const t = String(texto || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  const e = ESPECIALIDADES.find(([, re]) => re.test(t) || re.test(String(texto || "").toUpperCase()));
  return e ? e[0] : "OTROS";
};

// GET /api/cotizaciones/:id/pedido-proveedor?modo=sin_precio|todas
// Excel para pedir precio a proveedores, SIN nuestros valores: hoja General con todo y una hoja por especialidad
// (pinturas, eléctrico, gasfitería...), para enviar cada parte al proveedor que corresponde.
const descargarPedidoProveedor = async (req, res) => {
  try {
    const cot = await Cotizacion.findByPk(req.params.id);
    if (!cot) return res.status(404).json({ ok: false, error: "Cotización no encontrada" });
    const ExcelJS = require("exceljs");
    const emp = datosEmpresa(cot.empresa, await getParametros());
    const items = cot.items || [];
    const sinPrecio = items.filter((i) => !(Number(i.costo) > 0));
    // Nunca vacío: si todas tienen precio (o se pidió), van todas
    const lineas = req.query.modo === "todas" || req.query.todas === "1" || !sinPrecio.length ? items : sinPrecio;
    const ids = [...new Set(lineas.map((i) => i.producto_id).filter(Boolean))];
    const cats = new Map((ids.length ? await Producto.findAll({ where: { id: ids }, attributes: ["id", "categoria"], raw: true }) : []).map((p) => [p.id, p.categoria]));
    const filas = lineas.map((i, k) => ({ n: k + 1, desc: i.descripcion_cliente || i.nombre, cant: Number(i.cantidad), unidad: i.unidad || "", esp: especialidadDe(i.descripcion_cliente || i.nombre, cats.get(i.producto_id)) }));

    const wb = new ExcelJS.Workbook();
    const hoja = (nombre, lista, conEsp) => {
      const ws = wb.addWorksheet(nombre.replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
      ws.columns = conEsp
        ? [{ width: 6 }, { width: 18 }, { width: 60 }, { width: 11 }, { width: 12 }, { width: 18 }, { width: 18 }, { width: 28 }]
        : [{ width: 6 }, { width: 62 }, { width: 11 }, { width: 12 }, { width: 18 }, { width: 18 }, { width: 28 }];
      ws.addRow([`SOLICITUD DE COTIZACIÓN · ${emp.nombre || (cot.empresa === "tactics" ? "Tactics Inversiones" : "Inversiones Kenott")}${conEsp ? "" : ` · ${nombre}`}`]).font = { bold: true, size: 13 };
      ws.addRow([`Referencia: ${idCotizacion(cot)}${cot.lugar_entrega ? ` · Entrega en ${cot.lugar_entrega}` : ""} · Fecha ${hoyISO().split("-").reverse().join("-")}`]);
      ws.addRow(["Por favor indicar precio unitario NETO (sin IVA), marca y plazo de entrega."]);
      ws.addRow([]);
      const titulos = ["N°", ...(conEsp ? ["Especialidad"] : []), "Descripción", "Cantidad", "Unidad", "Precio unit. neto", "Marca", "Observación / plazo"];
      const h = ws.addRow(titulos);
      h.font = { bold: true, color: { argb: "FFFFFFFF" } };
      h.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF26747B" } }; });
      lista.forEach((f, k) => {
        const r = ws.addRow([conEsp ? f.n : k + 1, ...(conEsp ? [f.esp] : []), f.desc, f.cant, f.unidad, null, "", ""]);
        const cDesc = conEsp ? 3 : 2, cPrecio = conEsp ? 6 : 5;
        r.getCell(cDesc).alignment = { wrapText: true, vertical: "top" };
        r.getCell(cPrecio).numFmt = '"$"#,##0';
        r.eachCell({ includeEmpty: true }, (c, n) => { if (n <= titulos.length) c.border = { bottom: { style: "hair", color: { argb: "FFBBBBBB" } } }; });
      });
      ws.views = [{ state: "frozen", ySplit: 5 }];
    };
    hoja("General", [...filas].sort((a, b) => a.esp.localeCompare(b.esp) || a.n - b.n), true);
    const grupos = [...new Set(filas.map((f) => f.esp))].sort();
    if (grupos.length > 1) for (const g of grupos) hoja(g, filas.filter((f) => f.esp === g), false);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="Pedido_cotizacion_${idCotizacion(cot)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.status(500).json({ ok: false, error: "No se pudo generar el Excel" });
  }
};

// POST /api/cotizaciones/:id/leer-proveedor   (multipart: archivo)
// Lee la cotización del proveedor y propone, para cada línea de nuestra cotización, el precio que corresponde.
const leerProveedor = handler(async (req, res) => {
  const cot = await Cotizacion.findByPk(req.params.id);
  if (!cot) throw new ErrorNegocio("Cotización no encontrada", 404);
  if (!req.file) throw new ErrorNegocio("Adjunta la cotización del proveedor");
  const doc = await ia.extraerDocumento(req.file, firma(req));
  // Se calza cada línea del proveedor contra las líneas de esta cotización (no contra todo el catálogo)
  const items = cot.items || [];
  const indice = ia.crearIndice(items.map((i, k) => ({ id: k + 1, nombre: `${i.descripcion_cliente || ""} ${i.nombre || ""}`.trim(), unidad: i.unidad })));
  const calzadas = await ia.calzarLineas(doc.lineas, indice, { usuario: firma(req), tipo: "cotizacion_proveedor", archivo: req.file.originalname });
  const RANGO = { exacto: 0, equivalente: 1, parecido: 2 };
  const elegidas = new Set();
  const propuesta = items.map((i, k) => {
    const l = calzadas.filter((c) => c.producto_id === k + 1 && c.calce !== "sin_producto" && !elegidas.has(c))
      .sort((a, b2) => (RANGO[a.calce] ?? 3) - (RANGO[b2.calce] ?? 3))[0];
    if (l) elegidas.add(l);
    return {
      idx: k, descripcion: i.descripcion_cliente || i.nombre, cantidad: i.cantidad, unidad: i.unidad, costo_actual: Number(i.costo) || 0,
      producto: i.producto_id ? `${i.codigo} · ${i.nombre}` : null,
      proveedor_linea: l ? { descripcion: l.descripcion, precio_neto: l.precio_neto, marca: l.marca, unidad: l.unidad, calce: l.calce, nota: l.nota } : null,
    };
  });
  const usadas = new Set([...elegidas].map((c) => c.descripcion));
  res.json({ ok: true, data: { encabezado: doc.encabezado, control: doc.control, archivo: req.file.originalname, propuesta, sin_usar: doc.lineas.filter((l) => !usadas.has(l.descripcion)).map((l) => ({ descripcion: l.descripcion, precio_neto: l.precio_neto })) } });
});

// POST /api/cotizaciones/:id/aplicar-proveedor
// { proveedor, documento, fecha, lineas: [{ idx, precio, descripcion_proveedor, marca }] }
// Guarda el precio en el catálogo (historial del proveedor; las líneas que no estaban en catálogo se crean como
// producto nuevo en POR CLASIFICAR) y actualiza el costo y el precio de venta de esas líneas. Vuelve a "En ejecución".
const aplicarProveedor = handler(async (req, res) => {
  const b = req.body || {};
  const proveedor = normProv(b.proveedor);
  if (!proveedor) throw new ErrorNegocio("Indica el proveedor");
  if (require("../services/precios").esGenerico(proveedor)) throw new ErrorNegocio(`"${proveedor}" no es un proveedor: escribe el nombre real del proveedor`);
  const lineas = (b.lineas || []).filter((l) => Number(l.precio) > 0);
  if (!lineas.length) throw new ErrorNegocio("No hay precios para aplicar");
  const cot = await sequelize.transaction(async (t) => {
    const c = await Cotizacion.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!c) throw new ErrorNegocio("Cotización no encontrada", 404);
    if (!EDITABLES.includes(c.estado)) throw new ErrorNegocio(`No se puede modificar una cotización ${c.estado}`);
    let ficha = await Proveedor.findOne({ where: sequelize.where(sequelize.fn("upper", sequelize.col("nombre")), proveedor), transaction: t });
    if (!ficha) ficha = await Proveedor.create({ nombre: proveedor, tipo: "proveedor" }, { transaction: t });
    const origen = await origenDe(ficha.nombre, t);
    const params = await getParametros(t);
    const items = (c.items || []).map((i) => ({ ...i }));
    let siguiente = (Number(await Producto.max("codigo", { transaction: t })) || 0) + 1;
    for (const l of lineas) {
      const it = items[Number(l.idx)];
      if (!it) continue;
      const precio = Math.round(Number(l.precio));
      let p = it.producto_id ? await Producto.findByPk(it.producto_id, { transaction: t, lock: t.LOCK.UPDATE }) : null;
      if (!p) {
        p = await Producto.create({ codigo: siguiente++, nombre: String(it.descripcion_cliente || it.nombre).trim().toUpperCase().slice(0, 250), categoria: "POR CLASIFICAR", unidad: String(it.unidad || "UNIDAD").toUpperCase() }, { transaction: t });
        await registrar({ usuario: firma(req), tabla: "productos", registro_id: p.id, campo: "creado", despues: p.nombre, motivo: `Desde cotización ${idCotizacion(c)} (precio de ${ficha.nombre})` }, t);
      }
      await PrecioProveedor.create({
        producto_id: p.id, proveedor: ficha.nombre, precio, fecha: b.fecha || new Date(), documento: b.documento || "S/N (cotización proveedor)",
        descripcion_proveedor: l.descripcion_proveedor || null, marca: l.marca || null, unidad: it.unidad || null, cantidad: it.cantidad || null,
        origen, creado_por: firma(req),
      }, { transaction: t });
      await recalcular(p, { t, usuario: firma(req), motivo: `Cotización ${ficha.nombre} ${b.documento || ""} para ${idCotizacion(c)}`.trim() });
      Object.assign(it, {
        producto_id: p.id, codigo: p.codigo, nombre: p.nombre, caso: it.caso === "nuevo" ? "mismo" : it.caso,
        costo: precio, proveedor: ficha.nombre, fecha_precio: b.fecha || hoyISO(),
        precio: precioVenta(precio, c.tipo_precio, params),
      });
    }
    await c.update({ items, ...calcularTotales(items), costo_total: costoCotizacion(items), estado: c.estado === "espera_proveedor" ? "borrador" : c.estado }, { transaction: t });
    return c;
  });
  res.json({ ok: true, data: vista(req)(cot) });
});

// GET /api/cotizaciones/:id/excel   (plantilla de la empresa, sin costos)
const limpioArchivo = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w\s.-]/g, "").trim().slice(0, 60) || "cliente";
const nombreArchivo = (cot, ext) => `${idCotizacion(cot)}${cot.anterior ? "_anterior" : ""}-${limpioArchivo(cot.cliente)}.${ext}`;
const descargarExcel = async (req, res) => {
  try {
    const cot = await Cotizacion.findByPk(req.params.id);
    if (!cot) return res.status(404).json({ ok: false, error: "Cotización no encontrada" });
    const wb = await excelCotizacion(cot.toJSON(), datosEmpresa(cot.empresa, await getParametros()), { papel: req.query.papel });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${nombreArchivo(cot, "xlsx")}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.status(500).json({ ok: false, error: error.message });
  }
};

// GET /api/cotizaciones/:id/interna?modo=simple|full   (hoja interna con costos: no se envía)
// simple: cotizado, caso, venta, compra, 3 mejores proveedores y utilidad · full: todo el detalle
const descargarInterna = async (req, res) => {
  try {
    if (!veCostos(req)) return res.status(403).json({ ok: false, error: "Sin acceso a costos" });
    const cot = await Cotizacion.findByPk(req.params.id);
    if (!cot) return res.status(404).json({ ok: false, error: "Cotización no encontrada" });
    const simple = req.query.modo === "simple";
    const c = cot.toJSON();
    const wb = simple
      ? await excelInternoSimple(c, await require("../services/cuadroCompra").opcionesInterna(c.items || []))
      : await excelInterno(c, await getParametros(), precioVenta);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="INTERNA_${simple ? "SIMPLE" : "FULL"}_${nombreArchivo(cot, "xlsx")}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.status(500).json({ ok: false, error: error.message });
  }
};

// GET /api/cotizaciones/:id/pdf   (plantilla de la empresa, sin costos)
const descargarPdf = async (req, res) => {
  try {
    const cot = await Cotizacion.findByPk(req.params.id);
    if (!cot) return res.status(404).json({ ok: false, error: "Cotización no encontrada" });
    const emp = datosEmpresa(cot.empresa, await getParametros());
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `${req.query.ver === "1" ? "inline" : "attachment"}; filename="${nombreArchivo(cot, "pdf")}"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    pdfCotizacion(cot.toJSON(), emp, res, { papel: req.query.papel });
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.status(500).json({ ok: false, error: error.message });
  }
};


// --- Revisar y corregir el costo cotizado (gerencia) ------------------------------------------------
// Para comparar lo comprado con lo cotizado: muestra el costo de cada línea y marca las que no tienen sentido
// (costo mayor que su precio de venta). Corregir solo cambia el costo interno de la cotización: no cambia
// precios, totales ni el documento enviado al cliente.
const lineasCosto = (cot) => (cot.items || []).map((i, k) => {
  const cant = Number(i.cantidad) || 0, costo = Number(i.costo) || 0, precio = Number(i.precio_unitario ?? i.precio) || 0;
  return { k, descripcion: i.descripcion_cliente || i.nombre || "", nombre: i.nombre || "", unidad: i.unidad || "", cantidad: cant,
    costo, precio, componentes: (i.componentes || []).map((c) => ({ nombre: c.nombre, por_unidad: Number(c.por_unidad), costo: Number(c.costo) || 0 })),
    total_costo: Math.round(costoLineaUnit(i) * cant), total_venta: Math.round(precio * cant),
    sospechosa: costo > 0 && precio > 0 && costo > precio * 1.5, corregido: i.costo_corregido || null };
});
const getCostos = handler(async (req, res) => {
  const cot = await Cotizacion.findByPk(req.params.id);
  if (!cot) throw new ErrorNegocio("Cotización no encontrada", 404);
  const lineas = lineasCosto(cot);
  res.json({ ok: true, data: { id: cot.id, numero: cot.numero, empresa: cot.empresa, cliente: cot.cliente, subtotal: Number(cot.subtotal), costo_total: Number(cot.costo_total),
    suma_lineas: lineas.reduce((s, l) => s + l.total_costo, 0), lineas } });
});
// PUT { cambios: [{ k, costo }], motivo }
const corregirCostos = handler(async (req, res) => {
  const b = req.body || {};
  const motivo = String(b.motivo || "").trim();
  if (!motivo) throw new ErrorNegocio("Indica el motivo de la corrección");
  const cambios = Array.isArray(b.cambios) ? b.cambios : [];
  if (!cambios.length) throw new ErrorNegocio("No hay cambios");
  const cot = await sequelize.transaction(async (t) => {
    const c = await Cotizacion.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!c) throw new ErrorNegocio("Cotización no encontrada", 404);
    const items = (c.items || []).map((i) => ({ ...i }));
    for (const x of cambios) {
      const it = items[Number(x.k)];
      const nuevo = Number(x.costo);
      if (!it || !(nuevo >= 0)) continue;
      if (Number(it.costo || 0) === nuevo) continue;
      it.costo_corregido = { antes: Number(it.costo || 0), fecha: new Date().toISOString().slice(0, 10), usuario: firma(req), motivo };
      it.costo = nuevo;
    }
    const costo_total = costoCotizacion(items);
    await c.update({ items, costo_total }, { transaction: t });
    return c;
  });
  res.json({ ok: true, data: { costo_total: Number(cot.costo_total) } });
});

// GET /api/cotizaciones/revisar-id?id=&cliente_id=&nombre=
// ¿El ID de la cotización es un proceso que está en Merc. Público? Si no (o va sin ID), procesos abiertos o recientes
// del mismo organismo para sugerir el correcto.
const revisarId = handler(async (req, res) => {
  const id = String(req.query.id || "").trim().toUpperCase();
  const lic = esCodigoProceso(id) ? await Licitacion.findByPk(id, { attributes: ["codigo", "fecha_cierre"] }) : null;
  const existe = esCodigoProceso(id) ? !!lic : null;
  // ¿Ya cerró? (para avisar antes de finalizar)
  // Si figura cerrado, se pregunta de nuevo a Mercado Público (segundo llamado corre el cierre)
  if (lic?.fecha_cierre && new Date(lic.fecha_cierre) < new Date()) { try { await require("../services/mercadoPublico").refrescarCierre(await Licitacion.findByPk(id)); await lic.reload(); } catch { /* sin conexión: se usa lo guardado */ } }
  const cerrado = lic?.fecha_cierre && new Date(lic.fecha_cierre) < new Date() ? lic.fecha_cierre : null;
  let sugerencias = [];
  if (!existe) {
    const c = req.query.cliente_id ? await Cliente.findByPk(Number(req.query.cliente_id)) : null;
    const NO = new Set(["I", "IL", "ILUSTRE", "MUNICIPALIDAD", "MUNICIPAL", "DE", "DEL", "LA", "LAS", "LOS", "EL", "Y", "GOBIERNO", "REGIONAL", "SERVICIO"]);
    const pal = String(c?.nombre || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^A-Z0-9]+/).filter((w) => w.length > 1 && !NO.has(w));
    if (pal.length) {
      // Solo procesos abiertos: los que ya cerraron no se pueden postular
      const ls = await Licitacion.findAll({ where: { [Op.and]: pal.map((w) => ({ organismo: { [Op.iLike]: `%${w}%` } })), [Op.or]: [{ fecha_cierre: { [Op.gte]: new Date() } }, { fecha_cierre: null }] },
        attributes: ["codigo", "nombre", "organismo", "fecha_cierre", "estado_interno"], order: [["fecha_cierre", "DESC"]], limit: 8 });
      const palN = new Set(String(req.query.nombre || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^A-Z0-9]+/).filter((w) => w.length > 3));
      sugerencias = ls.map((l) => ({ ...l.toJSON(), parecido: String(l.nombre || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^A-Z0-9]+/).filter((w) => palN.has(w)).length }))
        .filter((l) => l.codigo !== id).sort((a, b) => b.parecido - a.parecido).slice(0, 3);
    }
  }
  res.json({ ok: true, data: { id, existe, cerrado, sugerencias } });
});

// POST /api/cotizaciones/vista-previa?papel=carta|oficio  (mismo cuerpo que crear/guardar; no guarda nada)
// Para ver cómo queda el PDF antes de finalizar la cotización.
const vistaPrevia = handler(async (req, res) => {
  const b = req.body || {};
  const previa = await sequelize.transaction(async (t) => {
    const { codigo_cliente, ...cliente } = await datosCliente(b, t);
    const actual = b.id ? await Cotizacion.findByPk(Number(b.id), { transaction: t }) : null;
    const items = await armarItems(b.items, cliente.tipo_precio, actual?.items || null, t);
    const params = await getParametros(t);
    const fecha = actual?.fecha || hoyISO();
    const validez = Number(b.validez_dias) || Number(params.validez_cotizacion_dias) || 30;
    const empresa = validarEmpresa(b.empresa);
    return { numero: actual?.numero || "(vista previa)", empresa, ...cliente,
      id_solicitud: String(b.id_solicitud || "").trim() || idDeCliente(codigo_cliente),
      lugar_entrega: String(b.lugar_entrega || "").trim() || null, plazo_entrega: String(b.plazo_entrega || "").trim() || params.plazo_entrega || null,
      nombre_cotizacion: sinIdEnNombre(b.nombre_cotizacion, b.id_solicitud) || null, fecha, fecha_validez: sumarDias(fecha, validez),
      items, ...calcularTotales(items), params };
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", 'inline; filename="vista-previa.pdf"');
  pdfCotizacion(previa, datosEmpresa(previa.empresa, previa.params), res, { papel: req.query.papel });
});

// GET /api/cotizaciones/embudo?desde=YYYY-MM-DD&hasta=YYYY-MM-DD — resumen de lo cotizado en un período:
// enviadas, pendientes de respuesta, ganadas (venta), perdidas y vencidas sin marcar; con la lista para ir a revisarlas
const embudo = handler(async (req, res) => {
  const iso = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x || "") ? x : null);
  const hasta = iso(req.query.hasta) || hoyISO();
  const desde = iso(req.query.desde) || sumarDias(hasta, -30);
  const cots = await Cotizacion.findAll({
    where: { estado: ["cotizacion", "aceptada", "rechazada", "vencida"], anterior: false, fecha: { [Op.between]: [desde, hasta] } },
    attributes: ["id", "numero", "empresa", "cliente", "id_solicitud", "nombre_cotizacion", "fecha", "fecha_validez", "subtotal", "estado", "motivo_estado", "venta_id", "ultimo_contacto", "proximo_contacto"],
    order: [["fecha", "DESC"], ["id", "DESC"]],
  });
  const codigos = [...new Set(cots.map((c) => String(c.id_solicitud || "").trim()).filter(esCodigoProceso))];
  const lics = codigos.length ? await Licitacion.findAll({ where: { codigo: codigos }, attributes: ["codigo", "estado", "fecha_cierre", "postulada_en"] }) : [];
  const licDe = new Map(lics.map((l) => [String(l.codigo).toUpperCase(), l]));
  const hoy = hoyISO();
  const grupoDe = (c) => (c.estado === "aceptada" ? "ganadas" : c.estado === "rechazada" ? "perdidas" : c.estado === "vencida" ? "sin_marcar" : "pendientes");
  const items = cots.map((c) => {
    const l = licDe.get(String(c.id_solicitud || "").trim().toUpperCase());
    const cerro = l?.fecha_cierre && new Date(l.fecha_cierre) < new Date();
    return { id: c.id, numero: c.numero, empresa: c.empresa, cliente: c.cliente, id_solicitud: c.id_solicitud, nombre: c.nombre_cotizacion, fecha: c.fecha,
      neto: Math.round(Number(c.subtotal) || 0), estado: c.estado, grupo: grupoDe(c), motivo: c.motivo_estado, venta_id: c.venta_id,
      dias: Math.max(0, Math.round((new Date(`${hoy}T12:00:00`) - new Date(`${c.fecha}T12:00:00`)) / 864e5)),
      mp: l ? { estado: l.estado, cierre: l.fecha_cierre, cerro: !!cerro, postulada: !!l.postulada_en } : esCodigoProceso(c.id_solicitud) ? { estado: null } : null,
      revisar: c.estado === "cotizacion" && (cerro || (c.fecha_validez && c.fecha_validez < hoy)) };
  });
  const resumen = {};
  for (const g of ["pendientes", "ganadas", "perdidas", "sin_marcar"]) {
    const xs = items.filter((x) => x.grupo === g);
    resumen[g] = { cantidad: xs.length, monto: xs.reduce((a, x) => a + x.neto, 0) };
  }
  resumen.enviadas = { cantidad: items.length, monto: items.reduce((a, x) => a + x.neto, 0) };
  resumen.revisar = items.filter((x) => x.revisar).length;
  const decididas = resumen.ganadas.cantidad + resumen.perdidas.cantidad;
  resumen.tasa = decididas ? Math.round((resumen.ganadas.cantidad / decididas) * 100) : null;
  res.json({ ok: true, data: { desde, hasta, resumen, items } });
});

// POST /api/cotizaciones/:id/cambiar-producto  { linea, producto_id }
// Corrige el producto del catálogo enlazado a una línea (ej. un candado que calzó mal). El precio al cliente no cambia;
// el costo pasa a ser el del producto correcto. Queda en el historial; si lo cambia Comercial, gerencia recibe un aviso.
const cambiarProducto = handler(async (req, res) => {
  const k = Number(req.body?.linea);
  const pid = Number(req.body?.producto_id);
  const r = await sequelize.transaction(async (t) => {
    const c = await Cotizacion.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!c) throw new ErrorNegocio("Cotización no encontrada", 404);
    if (c.estado === "aceptada" || c.venta_id) throw new ErrorNegocio("Esta cotización ya es una venta: corrige el producto en la venta (Operativo)");
    const items = [...(c.items || [])];
    if (!(k >= 0 && k < items.length)) throw new ErrorNegocio("Línea no encontrada");
    const p = await Producto.findByPk(pid, { transaction: t });
    if (!p) throw new ErrorNegocio("Producto no encontrado", 404);
    const antes = items[k];
    if (Number(antes.producto_id) === p.id) return { c, antes, p, igual: true };
    items[k] = { ...antes, producto_id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad || antes.unidad, costo: Number(p.precio_compra) || 0,
      proveedor: p.proveedor ?? null, fecha_precio: p.fecha_precio ?? null, caso: "mismo", clave: antes.clave,
      nota_interna: `Producto corregido: antes ${antes.codigo ? `[${antes.codigo}] ` : ""}${antes.nombre || "sin producto"}` };
    await c.update({ items, costo_total: costoCotizacion(items) }, { transaction: t });
    await require("../services/precios").registrar({ usuario: firma(req), tabla: "cotizaciones", registro_id: c.id, campo: `linea ${k + 1} producto`,
      antes: `${antes.codigo || "—"} ${antes.nombre || ""}`.trim(), despues: `${p.codigo || "—"} ${p.nombre}`, motivo: `Cotización N° ${c.numero}: producto enlazado corregido` }, t);
    return { c, antes, p };
  });
  if (!r.igual) {
    const txt = `Cambió el producto de la línea ${k + 1} en la cotización N° ${r.c.numero} (${r.c.cliente || ""}): «${r.antes.nombre || "sin producto"}» → «${r.p.nombre}»`;
    const enc = require("../services/encargos");
    await enc.actividad(req, txt, { tipo: "cotizacion", ref: r.c.numero });
    await enc.avisarGerencia(req, { tipo: "cotizacion", ref: r.c.id, referencia: `Cotización N° ${r.c.numero} · ${r.c.cliente || ""}`, texto: txt });
  }
  res.json({ ok: true, data: vista(req)(r.c) });
});

module.exports = { embudo, cambiarProducto,
  vistaPrevia, revisarId,
  getCostos, corregirCostos, costoLineaUnit, costoCotizacion,
  postularCotizacion,
  descargarPedidoProveedor, leerProveedor, aplicarProveedor,
  registrarSeguimiento, cantidadPorSeguir, wherePorSeguir,
  descargarPdf, descargarInterna,
  getCotizaciones, getCotizacion, crearCotizacion, actualizarCotizacion, cambiarEstado, eliminarCotizacion, descargarExcel,
};
