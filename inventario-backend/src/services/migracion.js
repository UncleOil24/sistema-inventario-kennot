// Ajustes de datos al pasar del sistema de inventario al de ventas y cotizaciones.
// Es idempotente: se puede correr en cada arranque.
const sequelize = require("../../config/database");

async function migrar() {
  const q = (sql) => sequelize.query(sql);
  // Estados antiguos de cotización: pendiente -> cotizacion, vendida -> aceptada
  await q(`UPDATE cotizaciones SET estado = 'cotizacion' WHERE estado = 'pendiente'`);
  await q(`UPDATE cotizaciones SET estado = 'aceptada' WHERE estado = 'vendida'`);
  await q(`UPDATE cotizaciones SET fecha = "createdAt"::date WHERE fecha IS NULL`);
  await q(`UPDATE cotizaciones SET fecha_validez = fecha + COALESCE(validez_dias, 30) WHERE fecha_validez IS NULL`);
  // El N° de cotización ya no es único global sino por empresa (Kenott y Tactics llevan su propia numeración):
  // se borran los índices/restricciones únicos que eran solo sobre "numero"
  const [unicos] = await sequelize.query(`
    SELECT con.conname AS nombre, 'constraint' AS tipo FROM pg_constraint con
      JOIN pg_class t ON t.oid = con.conrelid
     WHERE t.relname = 'cotizaciones' AND con.contype = 'u'
       AND array_length(con.conkey, 1) = 1
       AND (SELECT attname FROM pg_attribute WHERE attrelid = t.oid AND attnum = con.conkey[1]) = 'numero'
    UNION
    SELECT i.relname, 'index' FROM pg_index x
      JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class t ON t.oid = x.indrelid
     WHERE t.relname = 'cotizaciones' AND x.indisunique AND NOT x.indisprimary AND x.indnatts = 1
       AND (SELECT attname FROM pg_attribute WHERE attrelid = t.oid AND attnum = x.indkey[0]) = 'numero'
       AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = x.indexrelid)`);
  for (const u of unicos) {
    await q(u.tipo === "constraint" ? `ALTER TABLE cotizaciones DROP CONSTRAINT IF EXISTS "${u.nombre}"` : `DROP INDEX IF EXISTS "${u.nombre}"`);
  }
  // Ventas que nacieron de una cotización: misma empresa
  await q(`UPDATE ventas v SET empresa = c.empresa FROM cotizaciones c WHERE v.cotizacion_id = c.id AND v.empresa <> c.empresa`);
  // Nombres de proveedor en mayúsculas (nombre corto)
  await q(`UPDATE proveedores SET nombre = UPPER(TRIM(nombre)) WHERE nombre <> UPPER(TRIM(nombre))`);
  // El índice único antiguo (empresa, numero) lo reemplaza uno que solo cuenta las cotizaciones nuevas
  await q(`DROP INDEX IF EXISTS cotizaciones_empresa_numero_uq`);
  await q(`ALTER TABLE cotizaciones DROP CONSTRAINT IF EXISTS cotizaciones_empresa_numero_uq`);
  await reinicioCotizaciones(q);
  await codigosClientes(q);
  await recorridoVentas();
  await catalogoPaso7();
  // "Cotizada" solo si de verdad existe una cotización con el ID del proceso (antes se marcaba al abrir el cotizador)
  await q(`UPDATE licitaciones l SET estado_interno = 'revisada' WHERE estado_interno = 'cotizada'
    AND NOT EXISTS (SELECT 1 FROM cotizaciones c WHERE UPPER(c.id_solicitud) = UPPER(l.codigo) AND c.estado NOT IN ('rechazada','vencida'))`);
  await idsDeClientes(q);
  // Finanzas fase 2: cada compra y gasto pertenece a la empresa de su venta; la fecha de la factura del proveedor
  // (para el IVA) es la de recepción si no se anotó otra
  await q(`UPDATE ordenes_compra o SET empresa = v.empresa FROM ventas v WHERE o.venta_id = v.id AND o.empresa IS NULL`);
  await q(`UPDATE ordenes_compra SET fecha_factura = COALESCE(fecha_recepcion::date, fecha) WHERE documento IS NOT NULL AND fecha_factura IS NULL`);
  await q(`UPDATE gastos g SET empresa = v.empresa FROM ventas v WHERE g.venta_id = v.id AND g.empresa IS NULL`);
  // Ventas anteriores al plazo por cliente: su plazo es el que tenían (vencimiento − fecha)
  await q(`UPDATE ventas SET plazo_pago_dias = GREATEST(fecha_vencimiento - fecha, 0) WHERE plazo_pago_dias IS NULL AND fecha_vencimiento IS NOT NULL`);
  await borradoresV0004(q);
  await postuladasV1(q);
  await ocPendienteV1(q);
  await giroEmpresasV1(q);
  await proveedoresGenericosV1(q);
  await proveedoresGenericosV2(q);
  await bacEnPernosBac();
  await mercadoLibreUnoV1();
  await ventasDescripcionClienteV1();
  await limpiarDescripcionesV1();
  await acidoMuriaticoLitroV1();
  await preciosConDocumentoV1();
  await pegamentoFactura159491V1();
  await codoTerminalFactura159491V1();
  await unirProveedoresV1();
  await guiasTextoV0008V1();
  setTimeout(() => revisionFotosVentaV1().catch((e) => console.error("revisión fotos", e.message)), 90e3);
  await acidoMallaC0041V1();
  await cloroTamborV0004V1();
  await guiasSeparadasV1(q);
  await escobillonV0004V1();
  await listasDeshechasV1();
  await gastosVentasAnuladasV1();
  // Compra Ágil: lugar de despacho desde lo que trajo el portal (sin ficha de licitación)
  await sequelize.query(`UPDATE licitaciones SET lugar_entrega = comuna WHERE fuente = 'compra_agil' AND lugar_entrega IS NULL AND comuna IS NOT NULL`).catch(() => {});
  // Ficha de licitación: la lista antigua de documentos (checklist) pasa a «documentos»
  await sequelize.query(`UPDATE licitaciones SET documentos = (SELECT COALESCE(jsonb_agg(jsonb_build_object('doc', x->>'doc', 'tipo', 'administrativo', 'obligatorio', true, 'inadmisible', false, 'origen', 'subir', 'listo', COALESCE((x->>'listo')::boolean, false))), '[]'::jsonb) FROM jsonb_array_elements(checklist) x)
    WHERE checklist IS NOT NULL AND jsonb_array_length(checklist) > 0 AND (documentos IS NULL OR documentos = '[]'::jsonb)`).catch((e) => console.error("documentos ficha", e.message));
  setTimeout(() => documentosVentaAlDiaV1().catch((e) => console.error("documentos de venta al día", e.message)), 150e3);
  await require("./precios").cargarAlias().catch(() => 0);
  await protegerTablas(q);
}

// 14-nov-2026 (gerencia): las 7 órdenes en borrador que se generaron solas para la V-0004 se descartan, para
// partir desde el cuadro de compra nuevo. Solo borradores (ninguna estaba recibida). Una sola vez.
async function borradoresV0004(q) {
  const [[hecho]] = await q(`SELECT valor FROM parametros WHERE clave = 'migracion_borradores_v0004'`);
  if (hecho) return;
  await sequelize.transaction(async (t) => {
    const tq = (s) => sequelize.query(s, { transaction: t });
    const [ocs] = await tq(`SELECT o.id, o.numero FROM ordenes_compra o JOIN ventas v ON v.id = o.venta_id WHERE v.numero = 'V-0004' AND o.estado = 'borrador'`);
    for (const o of ocs) {
      await tq(`UPDATE ordenes_compra SET estado = 'anulada', notas = CONCAT_WS(' · ', notas, 'Descartada: se parte desde el cuadro de compra nuevo (gerencia, 14-nov-2026)') WHERE id = ${Number(o.id)}`);
      await tq(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'ordenes_compra', ${Number(o.id)}, 'estado', 'borrador', 'anulada', 'V-0004: se parte desde el cuadro de compra nuevo', NOW())`);
    }
    if (ocs.length) console.log(`✓ V-0004: ${ocs.length} orden(es) en borrador descartadas (${ocs.map((o) => o.numero).join(", ")})`);
    await tq(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_borradores_v0004', '${new Date().toISOString()}', NOW(), NOW())`);
  });
}

// Postuladas (gerencia, 14-nov-2026): las licitaciones que ya tienen una cotización finalizada quedan como postuladas
async function postuladasV1(q) {
  const [[hecho]] = await q(`SELECT valor FROM parametros WHERE clave = 'migracion_postuladas_v1'`);
  if (hecho) return;
  const [filas] = await q(`WITH c AS (
      SELECT UPPER(TRIM(id_solicitud)) AS sol, MAX(id) AS id, COUNT(DISTINCT empresa) AS n_emp, MIN(empresa) AS empresa, MAX(fecha) AS fecha
      FROM cotizaciones WHERE estado IN ('cotizacion','aceptada','rechazada','vencida') AND NOT anterior AND id_solicitud IS NOT NULL GROUP BY 1)
    UPDATE licitaciones l SET estado_interno = 'postulada', postulada_cotizacion_id = c.id, postulada_en = c.fecha,
      postulada_empresa = CASE WHEN c.n_emp > 1 THEN 'ambas' ELSE c.empresa END, postulada_por = 'Sistema (cotización finalizada)'
    FROM c WHERE UPPER(l.codigo) = c.sol AND l.estado_interno <> 'descartada' AND l.estado_interno <> 'postulada' RETURNING l.codigo`);
  if (filas.length) console.log(`✓ ${filas.length} licitación(es) marcadas como postuladas (tenían cotización finalizada)`);
  await q(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_postuladas_v1', '${new Date().toISOString()}', NOW(), NOW())`);
}

// OC pendiente (gerencia, 15-nov-2026): las ventas con "pendiente" escrito como N° de OC quedan sin N° y marcadas como OC pendiente
async function ocPendienteV1(q) {
  const [[hecho]] = await q(`SELECT valor FROM parametros WHERE clave = 'migracion_oc_pendiente_v1'`);
  if (hecho) return;
  const [filas] = await q(`UPDATE ventas SET oc_pendiente = true, orden_compra_cliente = NULL
    WHERE orden_compra_cliente ~* '^\\s*(pendiente|por llegar|sin\\s*oc|s/?\\s*oc|-+|\\?)\\s*$' RETURNING numero`);
  if (filas.length) console.log(`✓ OC pendiente: ${filas.map((f) => f.numero).join(", ")}`);
  await q(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_oc_pendiente_v1', '${new Date().toISOString()}', NOW(), NOW())`);
}

// Giro y código de actividad económica de cada empresa (gerencia, 15-nov-2026)
async function giroEmpresasV1(q) {
  const [[hecho]] = await q(`SELECT valor FROM parametros WHERE clave = 'migracion_giro_v1'`);
  if (hecho) return;
  const valores = {
    empresa_giro: "Venta al por mayor de materiales de construcción, artículos de ferretería, gasfitería y calefacción", empresa_actividad: "466302",
    tactics_giro: "Otras actividades de venta al por menor en comercios no especializados n.c.p.", tactics_actividad: "471990",
  };
  for (const [clave, valor] of Object.entries(valores)) {
    await q(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${clave}', '${valor.replace(/'/g, "''")}', NOW(), NOW())
      ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, "updatedAt" = NOW()`);
  }
  console.log("✓ Giro y código de actividad de Kenott (466302) y Tactics (471990) actualizados");
  await q(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_giro_v1', '${new Date().toISOString()}', NOW(), NOW())`);
}

// Paso 7 (catálogo): unidad de medida de la lista cerrada (M11) y Brizz Pinturas excluido (M7)
// Nombres de relleno (OTROS, COTIZAR…) que quedaron guardados como proveedor: se borran sus precios (y se recalcula el
// precio de esos productos) y la ficha del proveedor si ninguna orden de compra la usa.
async function proveedoresGenericosV1(q) {
  const [[hecho]] = await q(`SELECT valor FROM parametros WHERE clave = 'migracion_prov_genericos_v1'`);
  if (hecho) return;
  const LISTA = ["OTRO", "OTROS", "COTIZAR", "POR COTIZAR", "A COTIZAR", "VARIOS", "PENDIENTE", "POR DEFINIR"];
  const enSql = LISTA.map((n) => `'${n}'`).join(",");
  const [afectados] = await q(`SELECT DISTINCT producto_id FROM precios_proveedor WHERE upper(trim(proveedor)) IN (${enSql})`);
  const [, borrados] = await q(`DELETE FROM precios_proveedor WHERE upper(trim(proveedor)) IN (${enSql})`);
  const Producto = require("../models/Producto");
  const { recalcular } = require("./precios");
  for (const { producto_id: id } of afectados) {
    const p = await Producto.findByPk(id);
    if (p) await recalcular(p, { usuario: "Sistema", motivo: "Se quitaron precios con nombre de relleno (OTROS, COTIZAR…)" }).catch((e) => console.error("recalcular", id, e.message));
  }
  const [usados] = await q(`SELECT DISTINCT p.nombre FROM proveedores p JOIN ordenes_compra o ON o.proveedor_id = p.id WHERE upper(trim(p.nombre)) IN (${enSql})`);
  await q(`DELETE FROM proveedores p WHERE upper(trim(p.nombre)) IN (${enSql}) AND NOT EXISTS (SELECT 1 FROM ordenes_compra o WHERE o.proveedor_id = p.id)`);
  console.log(`Proveedores de relleno: ${borrados?.rowCount ?? 0} precio(s) borrados, ${afectados.length} producto(s) recalculados${usados.length ? `; quedan por tener órdenes: ${usados.map((u) => u.nombre).join(", ")}` : ""}`);
  await q(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_prov_genericos_v1', '${new Date().toISOString()}', NOW(), NOW())`);
}

// Las órdenes con nombre de relleno quedan sin ficha de proveedor (solo con el nombre) y se borran esas fichas
async function proveedoresGenericosV2(q) {
  const [[hecho]] = await q(`SELECT valor FROM parametros WHERE clave = 'migracion_prov_genericos_v2'`);
  if (hecho) return;
  const enSql = ["OTRO", "OTROS", "COTIZAR", "POR COTIZAR", "A COTIZAR", "VARIOS", "PENDIENTE", "POR DEFINIR"].map((n) => `'${n}'`).join(",");
  await q(`UPDATE ordenes_compra o SET proveedor_id = NULL FROM proveedores p WHERE o.proveedor_id = p.id AND upper(trim(p.nombre)) IN (${enSql})`);
  await q(`DELETE FROM proveedores WHERE upper(trim(nombre)) IN (${enSql})`);
  await q(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_prov_genericos_v2', '${new Date().toISOString()}', NOW(), NOW())`);
}

// "BAC" se creó por error desde el cuadro de compra (no se encontraba PERNOS BAC): todo lo de BAC (órdenes, líneas de
// ventas y cotizaciones, precios si hubiera) pasa a PERNOS BAC y se borra la ficha BAC. Una sola vez.
async function bacEnPernosBac() {
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_bac_v1'`);
  if (hecho) return;
  const [[bac]] = await sequelize.query(`SELECT id FROM proveedores WHERE upper(trim(nombre)) = 'BAC'`);
  const [[pernos]] = await sequelize.query(`SELECT id, nombre FROM proveedores WHERE upper(trim(nombre)) = 'PERNOS BAC'`);
  if (bac && pernos) {
    const { propagarNombre, recalcularDeProveedor } = require("../controllers/proveedoresController");
    await sequelize.transaction(async (t) => {
      await propagarNombre("BAC", pernos.nombre, { proveedorId: pernos.id, t });
      await sequelize.query(`DELETE FROM proveedores WHERE id = ${Number(bac.id)}`, { transaction: t });
    });
    await recalcularDeProveedor(pernos.nombre, "Sistema", "BAC (creado por error) se juntó con PERNOS BAC").catch((e) => console.error("BAC", e.message));
    console.log("BAC se juntó con PERNOS BAC");
  }
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_bac_v1', '${new Date().toISOString()}', NOW(), NOW())`);
}

// Mercado Libre queda como un solo proveedor "MERCADO LIBRE"; el vendedor (ej. ATHE3198923) pasa a cada precio. Una vez.
async function mercadoLibreUnoV1() {
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_ml_v1'`);
  if (hecho) return;
  const { vendedorML } = require("./precios");
  const RE = "^(MERC(ADO)?\\.?\\s*LIBRE|MERCADOLIBRE)";
  const [precios] = await sequelize.query(`SELECT DISTINCT proveedor FROM precios_proveedor WHERE upper(trim(proveedor)) ~ '${RE}' AND upper(trim(proveedor)) <> 'MERCADO LIBRE'`);
  const [fichas] = await sequelize.query(`SELECT id, nombre FROM proveedores WHERE upper(trim(nombre)) ~ '${RE}'`);
  const [ordenes] = await sequelize.query(`SELECT DISTINCT proveedor_nombre AS proveedor FROM ordenes_compra WHERE upper(trim(proveedor_nombre)) ~ '${RE}' AND upper(trim(proveedor_nombre)) <> 'MERCADO LIBRE'`);
  const variantes = [...new Set([...precios, ...ordenes].map((x) => x.proveedor).concat(fichas.map((f) => f.nombre)).filter((n) => n && n.trim().toUpperCase() !== "MERCADO LIBRE"))];
  if (variantes.length) {
    const { propagarNombre, recalcularDeProveedor } = require("../controllers/proveedoresController");
    await sequelize.transaction(async (t) => {
      let [[ml]] = await sequelize.query(`SELECT id FROM proveedores WHERE upper(trim(nombre)) = 'MERCADO LIBRE'`, { transaction: t });
      if (!ml) [[ml]] = await sequelize.query(`INSERT INTO proveedores (nombre, tipo, "createdAt", "updatedAt") VALUES ('MERCADO LIBRE', 'web', NOW(), NOW()) RETURNING id`, { transaction: t });
      for (const v of variantes) {
        const vend = vendedorML(v);
        if (vend) await sequelize.query(`UPDATE precios_proveedor SET vendedor = :vend WHERE upper(trim(proveedor)) = :v AND vendedor IS NULL`, { replacements: { vend, v: v.trim().toUpperCase() }, transaction: t });
        await propagarNombre(v, "MERCADO LIBRE", { proveedorId: ml.id, t });
      }
      await sequelize.query(`DELETE FROM proveedores WHERE upper(trim(nombre)) ~ '${RE}' AND id <> ${Number(ml.id)}`, { transaction: t });
    });
    await recalcularDeProveedor("MERCADO LIBRE", "Sistema", "Mercado Libre como un solo proveedor").catch((e) => console.error("ML", e.message));
    console.log(`Mercado Libre: ${variantes.length} nombre(s) juntados en MERCADO LIBRE`);
  }
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_ml_v1', '${new Date().toISOString()}', NOW(), NOW())`);
}

// Las ventas guardan lo que pidió el cliente (descripción de la cotización), para mostrarlo en el cuadro, las
// solicitudes y las órdenes. Las ventas anteriores lo toman de su cotización (misma línea). Una vez.
async function ventasDescripcionClienteV1() {
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_desc_cliente_v1'`);
  if (hecho) return;
  const [filas] = await sequelize.query(`SELECT v.id, v.items AS vi, c.items AS ci FROM ventas v JOIN cotizaciones c ON c.id = v.cotizacion_id`);
  let n = 0;
  for (const f of filas) {
    const vi = typeof f.vi === "string" ? JSON.parse(f.vi) : f.vi || [];
    const ci = typeof f.ci === "string" ? JSON.parse(f.ci) : f.ci || [];
    if (!vi.length || vi.length !== ci.length) continue;
    let cambio = false;
    const nuevos = vi.map((it, k) => {
      const c = ci[k];
      if (it.descripcion_cliente || !c || Number(c.producto_id ?? c.id) !== Number(it.producto_id)) return it;
      cambio = true;
      return { ...it, descripcion_cliente: c.descripcion_cliente || null, caso: it.caso || c.caso || null, clave: it.clave || c.clave || null };
    });
    if (cambio) { await sequelize.query(`UPDATE ventas SET items = :items WHERE id = :id`, { replacements: { items: JSON.stringify(nuevos), id: f.id } }); n++; }
  }
  console.log(`Descripción del cliente copiada a ${n} venta(s)`);
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_desc_cliente_v1', '${new Date().toISOString()}', NOW(), NOW())`);
}

// Descripciones con la cantidad pegada con un tabulador o con signos raros (salían como "“3", "“@", "•12" en el PDF):
// se limpian en cotizaciones, ventas, órdenes de compra y nombres de productos. Una vez.
async function limpiarDescripcionesV1() {
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_limpiar_desc_v1'`);
  if (hecho) return;
  const { limpiarTexto } = require("./textos");
  let n = 0;
  for (const [tabla, campos] of [["cotizaciones", ["descripcion_cliente", "nombre"]], ["ventas", ["descripcion_cliente", "nombre"]], ["ordenes_compra", ["descripcion_cliente", "nombre"]]]) {
    const [filas] = await sequelize.query(`SELECT id, items FROM ${tabla}`);
    for (const f of filas) {
      const items = typeof f.items === "string" ? JSON.parse(f.items) : f.items || [];
      let cambio = false;
      const nuevos = items.map((it) => {
        const x = { ...it };
        for (const c of campos) if (typeof x[c] === "string") { const l = limpiarTexto(x[c]); if (l !== x[c]) { x[c] = l; cambio = true; } }
        return x;
      });
      if (cambio) { await sequelize.query(`UPDATE ${tabla} SET items = :items WHERE id = :id`, { replacements: { items: JSON.stringify(nuevos), id: f.id } }); n++; }
    }
  }
  const [prods] = await sequelize.query(`SELECT id, nombre FROM productos`);
  for (const p of prods) {
    const l = limpiarTexto(p.nombre);
    if (l && l !== p.nombre) { await sequelize.query(`UPDATE productos SET nombre = :l WHERE id = :id`, { replacements: { l, id: p.id } }); n++; }
  }
  console.log(`Descripciones limpiadas en ${n} registro(s)`);
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_limpiar_desc_v1', '${new Date().toISOString()}', NOW(), NOW())`);
}

// N° 937 ácido muriático (por LITRO): el precio CYC $2.746 era del bidón de 5 L cargado como litro (pérdida falsa de −29%
// en la V-0004). Queda por litro: los precios CYC de bidón se dividen por 5, se agrega la factura CYC 142913 ($2.600 el bidón
// = $520/L), las ventas con ese costo pasan a $520 y se recuerda CYC [54514] → N° 937 × 5. Una vez.
async function acidoMuriaticoLitroV1() {
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_acido_937_v1'`);
  if (hecho) return;
  const [[p]] = await sequelize.query(`SELECT id, nombre FROM productos WHERE codigo = 937 AND upper(nombre) LIKE '%MURI%'`);
  if (p) {
    await sequelize.transaction(async (t) => {
      await sequelize.query(`UPDATE precios_proveedor SET precio = round(precio / 5), descripcion_proveedor = coalesce(descripcion_proveedor, '') || ' (bidón 5 L ÷ 5)' WHERE producto_id = ${p.id} AND upper(trim(proveedor)) = 'CYC' AND precio >= 2000`, { transaction: t });
      const [[ya]] = await sequelize.query(`SELECT id FROM precios_proveedor WHERE producto_id = ${p.id} AND upper(trim(proveedor)) = 'CYC' AND documento LIKE '%142913%'`, { transaction: t });
      if (!ya) await sequelize.query(`INSERT INTO precios_proveedor (producto_id, proveedor, precio, fecha, documento, descripcion_proveedor, origen, descartado, "createdAt", "updatedAt")
        VALUES (${p.id}, 'CYC', 520, '2026-11-19', 'FAC 142913', '[54514] ACIDO MURIATICO 5 LT DIDEVAL (bidón $2.600 ÷ 5)', 'proveedor', false, NOW(), NOW())`, { transaction: t });
      const [ventas] = await sequelize.query(`SELECT id, items FROM ventas WHERE estado <> 'anulada'`, { transaction: t });
      for (const v of ventas) {
        const items = typeof v.items === "string" ? JSON.parse(v.items) : v.items || [];
        let cambio = false;
        const nuevos = items.map((it) => (Number(it.producto_id) === p.id && String(it.proveedor || "").toUpperCase() === "CYC" && Number(it.costo) >= 2000 ? (cambio = true, { ...it, costo: 520 }) : it));
        if (cambio) {
          const costo = require("./cuadroCompra").costoItems(nuevos);
          await sequelize.query(`UPDATE ventas SET items = :items, costo_total = :costo WHERE id = :id`, { replacements: { items: JSON.stringify(nuevos), costo: Math.round(costo), id: v.id }, transaction: t });
        }
      }
      await require("./presentaciones").aprender({ proveedor: "CYC", codigo_proveedor: "54514", descripcion: "ACIDO MURIATICO 5 LT DIDEVAL", producto_id: p.id, factor: 5, usuario: "Sistema" }, t);
    });
    const Producto = require("../models/Producto");
    const prod = await Producto.findByPk(p.id);
    await require("./precios").recalcular(prod, { usuario: "Sistema", motivo: "CYC ácido muriático por litro (bidón 5 L ÷ 5)" }).catch((e) => console.error("937", e.message));
    console.log("N° 937 ácido muriático: precio CYC por litro ($520)");
  }
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_acido_937_v1', '${new Date().toISOString()}', NOW(), NOW())`);
}

// Regla del 25-nov-2026: manda el precio con cotización o factura; los sin documento quedan de referencia.
// Una vez: se recalculan los productos que tienen precios de los dos tipos (los demás no cambian).
async function preciosConDocumentoV1() {
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_precios_con_documento_v1'`);
  if (hecho) return;
  const [ids] = await sequelize.query(`SELECT producto_id FROM precios_proveedor WHERE NOT descartado GROUP BY producto_id
    HAVING bool_or(coalesce(trim(documento), '') <> '' AND upper(trim(documento)) <> 'PLANILLA' AND upper(trim(documento)) NOT LIKE 'SISTEMA%')
       AND bool_or(coalesce(trim(documento), '') = '' OR upper(trim(documento)) = 'PLANILLA' OR upper(trim(documento)) LIKE 'SISTEMA%')`);
  const Producto = require("../models/Producto");
  const { recalcular } = require("./precios");
  let cambiados = 0;
  for (const { producto_id } of ids) {
    const p = await Producto.findByPk(producto_id);
    if (!p) continue;
    const antes = Number(p.precio_compra);
    await recalcular(p, { usuario: "Sistema", motivo: "Manda el precio con cotización o factura (los sin documento quedan de referencia)" }).catch((e) => console.error("precio con documento", producto_id, e.message));
    if (Number(p.precio_compra) !== antes) cambiados++;
  }
  console.log(`Precios con documento: ${ids.length} productos revisados, ${cambiados} cambiaron de precio vigente`);
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_precios_con_documento_v1', :v, NOW(), NOW())`, { replacements: { v: `${new Date().toISOString()} · ${cambiados} de ${ids.length}` } });
}

// 28-nov-2026 (gerencia): factura 159491 de Ferrecom (Chilemat/Madesur). El pegamento N° 1488 (3 potes) quedó como
// complemento a $0 en V-0013, cuando era 1 para la línea de adhesivo de V-0007 (Forestal) y 2 para la línea de
// pegamento de V-0013 (Ejército). Una sola vez y solo si todo está como se espera; si no, no toca nada y lo anota.
async function pegamentoFactura159491V1() {
  const CLAVE = "migracion_pegamento_159491_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  const OrdenCompra = require("../models/OrdenCompra");
  const Venta = require("../models/Venta");
  const Producto = require("../models/Producto");
  const { Op } = require("sequelize");
  const { costoItems } = require("./cuadroCompra");
  const nota = async (txt, t) => {
    await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', :v, NOW(), NOW())`, { replacements: { v: txt.slice(0, 900) }, transaction: t });
    await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'ordenes_compra', 0, 'factura 159491', '', :v, 'Corrección pegamento N° 1488: 1 a V-0007 y 2 a V-0013 (gerencia, 28-nov-2026)', NOW())`, { replacements: { v: txt.slice(0, 900) }, transaction: t });
    console.log(`Pegamento factura 159491: ${txt}`);
  };
  try {
    await sequelize.transaction(async (t) => {
      const pr = await Producto.findOne({ where: { codigo: 1488 }, transaction: t });
      const v07 = await Venta.findOne({ where: { numero: "V-0007" }, transaction: t, lock: t.LOCK.UPDATE });
      const v13 = await Venta.findOne({ where: { numero: "V-0013" }, transaction: t, lock: t.LOCK.UPDATE });
      const ocs = await OrdenCompra.findAll({ where: { estado: { [Op.ne]: "anulada" }, documento: { [Op.in]: ["0000159491", "159491", "000159491"] } }, transaction: t, lock: t.LOCK.UPDATE });
      if (!pr || !v07 || !v13) return nota("omitida: no se encontró el producto 1488 o las ventas V-0007 / V-0013", t);
      const o13 = ocs.find((o) => o.venta_id === v13.id && (o.items || []).some((it) => Number(it.producto_id) === pr.id && Number(it.cantidad) === 3));
      const o07 = ocs.find((o) => o.venta_id === v07.id);
      if (!o13 || !o07) return nota(`omitida: no se encontraron las compras de la factura 159491 esperadas (hay ${ocs.map((o) => o.numero).join(", ") || "ninguna"})`, t);
      const kComp = (v13.items || []).findIndex((it) => it.complemento_de && Number(it.producto_id) === pr.id && Number(it.cantidad) === 3 && !Number(it.precio));
      const kLin13 = (v13.items || []).findIndex((it) => !it.complemento_de && /PEGAMENTO|ADHESIVO/i.test(`${it.descripcion_cliente || ""} ${it.nombre || ""}`));
      const kLin07 = (v07.items || []).findIndex((it) => !it.complemento_de && /ADHESIVO|PEGAMENTO/i.test(`${it.descripcion_cliente || ""} ${it.nombre || ""}`));
      if (kComp < 0 || kLin13 < 0 || kLin07 < 0) return nota(`omitida: no calzan las líneas (complemento ${kComp}, pegamento V-0013 ${kLin13}, adhesivo V-0007 ${kLin07})`, t);
      const fecha = "2026-11-28";
      const conPegamento = (it) => (Number(it.producto_id) === pr.id ? it : { ...it, producto_id: pr.id, codigo: pr.codigo, nombre: pr.nombre,
        cambio: { antes: it.nombre, fecha, motivo: "Comprado como " + pr.nombre + " (FACT. 159491 Ferrecom)" } });
      // Ventas: V-0013 sin el complemento y con su línea de pegamento comprada; V-0007 con su línea de adhesivo comprada
      const i13 = (v13.items || []).map((it, k) => (k === kLin13 ? conPegamento(it) : it)).filter((_, k) => k !== kComp);
      const i07 = (v07.items || []).map((it, k) => (k === kLin07 ? conPegamento(it) : it));
      await v13.update({ items: i13, costo_total: costoItems(i13) }, { transaction: t });
      await v07.update({ items: i07, costo_total: costoItems(i07) }, { transaction: t });
      // Compras: 1 pote pasa de la de V-0013 a la de V-0007, con su neto y su IVA
      const it13 = o13.items.find((it) => Number(it.producto_id) === pr.id);
      const unit = Math.round(Number(it13.precio));
      const ivaU = Number(o13.subtotal) > 0 ? Math.round(unit * Number(o13.iva) / Number(o13.subtotal)) : Math.round(unit * 0.19);
      for (const o of [o13, o07]) await OrdenCompra.quitarPagosAutomaticos(o, t);
      await o13.reload({ transaction: t }); await o07.reload({ transaction: t });
      await o13.update({ items: o13.items.map((it) => (it === undefined ? it : Number(it.producto_id) === pr.id ? { ...it, cantidad: 2 } : it)),
        subtotal: Number(o13.subtotal) - unit, iva: Number(o13.iva) - ivaU, total: Number(o13.total) - unit - ivaU }, { transaction: t });
      await o07.update({ items: [...(o07.items || []), { ...it13, cantidad: 1 }], subtotal: Number(o07.subtotal) + unit, iva: Number(o07.iva) + ivaU, total: Number(o07.total) + unit + ivaU }, { transaction: t });
      for (const o of [o13, o07]) { await o.reload({ transaction: t }); if (Number(o.monto_pagado) > Number(o.total)) await OrdenCompra.update({ monto_pagado: Number(o.total), estado_pago: "pagada" }, { where: { id: o.id }, transaction: t, hooks: false }); }
      await nota(`hecha: ${o13.numero} (V-0013) queda con 2 potes y ${o07.numero} (V-0007) recibe 1 pote (${unit} neto + ${ivaU} IVA); se quitó el complemento de V-0013 y las líneas de pegamento/adhesivo de ambas ventas quedan compradas con el N° 1488`, t);
    });
  } catch (e) { console.error("pegamento 159491", e.message); }
}

// 28-nov-2026 (gerencia): en la misma factura 159491, el codo 90° y el terminal HI (2 de cada uno) quedaron en la compra
// de V-0013 (Ejército) por el reparto, pero eran de V-0007 (Forestal). Pasan a la compra de V-0007 con su neto e IVA.
// Una sola vez y solo si todo está como se espera; si no, no toca nada y lo anota.
async function codoTerminalFactura159491V1() {
  const CLAVE = "migracion_codo_terminal_159491_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  const OrdenCompra = require("../models/OrdenCompra");
  const Venta = require("../models/Venta");
  const Producto = require("../models/Producto");
  const { Op } = require("sequelize");
  const { costoItems } = require("./cuadroCompra");
  const nota = async (txt, t) => {
    await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', :v, NOW(), NOW())`, { replacements: { v: txt.slice(0, 900) }, transaction: t });
    await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'ordenes_compra', 0, 'factura 159491', '', :v, 'Corrección codo 90° y terminal HI: de V-0013 a V-0007 (gerencia, 28-nov-2026)', NOW())`, { replacements: { v: txt.slice(0, 900) }, transaction: t });
    console.log(`Codo/terminal factura 159491: ${txt}`);
  };
  try {
    await sequelize.transaction(async (t) => {
      const v07 = await Venta.findOne({ where: { numero: "V-0007" }, transaction: t, lock: t.LOCK.UPDATE });
      const v13 = await Venta.findOne({ where: { numero: "V-0013" }, transaction: t, lock: t.LOCK.UPDATE });
      const ocs = await OrdenCompra.findAll({ where: { estado: { [Op.ne]: "anulada" }, documento: { [Op.in]: ["0000159491", "159491", "000159491"] } }, transaction: t, lock: t.LOCK.UPDATE });
      if (!v07 || !v13) return nota("omitida: no se encontraron las ventas V-0007 / V-0013", t);
      const o13 = ocs.find((o) => o.venta_id === v13.id);
      const o07 = ocs.find((o) => o.venta_id === v07.id);
      if (!o13 || !o07) return nota(`omitida: no se encontraron las compras de V-0013 y V-0007 de la factura 159491 (hay ${ocs.map((o) => o.numero).join(", ") || "ninguna"})`, t);
      const esCodo = (it) => /CODO/i.test(it.nombre || "") && /90/.test(it.nombre || "");
      const esTerm = (it) => /TERMINAL/i.test(it.nombre || "") && /HI\b|HIDR/i.test(it.nombre || "");
      const mover = (o13.items || []).filter((it) => (esCodo(it) || esTerm(it)) && Number(it.cantidad) === 2);
      if (mover.length !== 2 || !mover.some(esCodo) || !mover.some(esTerm)) return nota(`omitida: en ${o13.numero} no están el codo 90° y el terminal HI (2 c/u) como se esperaba`, t);
      const neto = mover.reduce((s2, it) => s2 + Math.round(Number(it.precio) * Number(it.cantidad)), 0);
      const iva = Number(o13.subtotal) > 0 ? Math.round(neto * Number(o13.iva) / Number(o13.subtotal)) : Math.round(neto * 0.19);
      for (const o of [o13, o07]) await OrdenCompra.quitarPagosAutomaticos(o, t);
      await o13.reload({ transaction: t }); await o07.reload({ transaction: t });
      await o13.update({ items: o13.items.filter((it) => !mover.includes(it) && !mover.some((m) => m.producto_id === it.producto_id && Number(m.cantidad) === Number(it.cantidad) && (esCodo(it) || esTerm(it)))),
        subtotal: Number(o13.subtotal) - neto, iva: Number(o13.iva) - iva, total: Number(o13.total) - neto - iva }, { transaction: t });
      await o07.update({ items: [...(o07.items || []), ...mover], subtotal: Number(o07.subtotal) + neto, iva: Number(o07.iva) + iva, total: Number(o07.total) + neto + iva }, { transaction: t });
      for (const o of [o13, o07]) { await o.reload({ transaction: t }); if (Number(o.monto_pagado) > Number(o.total)) await OrdenCompra.update({ monto_pagado: Number(o.total), estado_pago: "pagada" }, { where: { id: o.id }, transaction: t, hooks: false }); }
      // V-0007: sus líneas de codo y terminal quedan con el producto comprado (si tenían otro N° del catálogo)
      const i07 = [...(v07.items || [])]; const cambiadas = [];
      for (const m of mover) {
        if (i07.some((it) => Number(it.producto_id) === Number(m.producto_id))) continue;
        const cand = i07.map((it, k) => ({ it, k })).filter(({ it }) => !it.complemento_de && (esCodo(m) ? /CODO/i.test(`${it.descripcion_cliente || ""} ${it.nombre || ""}`) : /TERMINAL/i.test(`${it.descripcion_cliente || ""} ${it.nombre || ""}`)));
        if (cand.length !== 1) continue;
        const pr = await Producto.findByPk(m.producto_id, { transaction: t });
        if (!pr) continue;
        const { it, k } = cand[0];
        i07[k] = { ...it, producto_id: pr.id, codigo: pr.codigo, nombre: pr.nombre, cambio: { antes: it.nombre, fecha: "2026-11-28", motivo: `Comprado como ${pr.nombre} (FACT. 159491 Ferrecom)` } };
        cambiadas.push(pr.nombre);
      }
      if (cambiadas.length) await v07.update({ items: i07, costo_total: costoItems(i07) }, { transaction: t });
      await nota(`hecha: codo 90° y terminal HI (2 c/u, ${neto} neto + ${iva} IVA) pasan de ${o13.numero} (V-0013) a ${o07.numero} (V-0007)${cambiadas.length ? `; líneas de V-0007 conectadas: ${cambiadas.join(", ")}` : ""}`, t);
    });
  } catch (e) { console.error("codo/terminal 159491", e.message); }
}

// 28-nov-2026 (gerencia): FERRECOM es MADESUR (Inversiones y Comercial Ferrecom SpA, Chilemat / Madesur Talca) y
// ELECT. TALCA es ELECTRICIDAD TALCA. Se juntan: precios, productos, compras, ventas, cotizaciones, lo aprendido de
// sus facturas y la bandeja pasan al nombre que queda; el otro nombre queda como alias (se reconoce solo). Una vez.
async function unirProveedoresV1() {
  const CLAVE = "migracion_unir_proveedores_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  const Proveedor = require("../models/Proveedor");
  const { propagarNombre, recalcularDeProveedor } = require("../controllers/proveedoresController");
  const CAMPOS = ["razon_social", "rut", "contacto", "telefono", "email", "direccion", "comuna", "rubro", "notas", "plazo_pago_dias", "descuento_pronto_pago", "dias_pronto_pago"];
  const pares = [
    { viejos: ["FERRECOM", "FERRECOM SPA", "FERRECOM SPA."], nuevo: "MADESUR", completar: { rut: "77.235.104-6", razon_social: "INVERSIONES Y COMERCIAL FERRECOM SPA" } },
    { viejos: ["ELECT. TALCA", "ELECT TALCA", "ELECT.TALCA"], nuevo: "ELECTRICIDAD TALCA", completar: {} },
  ];
  const hechos = [];
  for (const par of pares) {
    try {
      await sequelize.transaction(async (t) => {
        const up = sequelize.fn("upper", sequelize.fn("trim", sequelize.col("nombre")));
        let destino = await Proveedor.findOne({ where: sequelize.where(up, par.nuevo), transaction: t });
        const viejas = await Proveedor.findAll({ where: sequelize.where(up, { [require("sequelize").Op.in]: par.viejos }), transaction: t });
        if (!destino && viejas.length) { destino = viejas.shift(); await destino.update({ nombre: par.nuevo }, { transaction: t }); }
        if (!destino) destino = await Proveedor.create({ nombre: par.nuevo }, { transaction: t });
        const completar = {};
        for (const v of viejas) for (const c of CAMPOS) if (!destino[c] && v[c] && completar[c] == null) completar[c] = v[c];
        for (const [c, v] of Object.entries(par.completar)) if (!destino[c] && completar[c] == null) completar[c] = v;
        completar.alias = [...new Set([...(destino.alias || []), ...par.viejos, ...viejas.flatMap((v) => v.alias || [])].map((x) => String(x).toUpperCase()).filter((x) => x !== par.nuevo))];
        await destino.update(completar, { transaction: t });
        for (const v of par.viejos) await propagarNombre(v, par.nuevo, { proveedorId: destino.id, t });
        for (const v of viejas) await v.destroy({ transaction: t });
        await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'proveedores', :id, 'unido', :a, :n, 'Mismo proveedor (gerencia, 28-nov-2026)', NOW())`,
          { replacements: { id: destino.id, a: par.viejos.join(", "), n: par.nuevo }, transaction: t });
      });
      await require("./precios").cargarAlias();
      const n = await recalcularDeProveedor(par.nuevo, "Sistema", `${par.viejos[0]} unido a ${par.nuevo}`).catch(() => 0);
      hechos.push(`${par.viejos[0]} → ${par.nuevo} (${n} productos)`);
    } catch (e) { console.error("unir proveedores", par.nuevo, e.message); hechos.push(`${par.nuevo}: error ${e.message}`); }
  }
  console.log(`Proveedores unidos: ${hechos.join(" · ")}`);
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', :v, NOW(), NOW())`, { replacements: { v: hechos.join(" · ").slice(0, 900) } });
}

// 28-nov-2026 (gerencia): el N° de guía solo puede ser un folio. Lo que se escribió como texto ("sin guia solo factura")
// se borra y la venta queda "factura sin guía". V-0008: la N° 161 subida es la cedible firmada (Juan Ahumada, Bodega Municipal Licantén).
async function guiasTextoV0008V1() {
  const CLAVE = "migracion_guias_texto_v0008_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  const [g] = await sequelize.query(`UPDATE ventas SET guia_despacho = NULL, forma_entrega = COALESCE(forma_entrega, 'factura')
    WHERE guia_despacho IS NOT NULL AND guia_despacho !~ '[0-9]' RETURNING numero`);
  const [d] = await sequelize.query(`UPDATE documentos_venta d SET tipo = 'cedible', recepcionada = true, recibido_por = 'Juan Ahumada',
      recepcion_fecha = '2026-11-29', recepcion_lugar = 'Bodega Municipal Licantén'
    FROM ventas v WHERE v.id = d.venta_id AND v.numero = 'V-0008' AND d.tipo = 'factura' AND regexp_replace(COALESCE(d.folio, ''), '\\D', '', 'g') = '161'
      AND d.mime LIKE 'image/%' RETURNING d.id`);
  const txt = `guías con texto borradas: ${g.map((x) => x.numero).join(", ") || "ninguna"} · V-0008 cedible 161: ${d.length ? "sí" : "no (no estaba como foto)"}`;
  await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'ventas', 0, 'documentos', '', :v, 'Corrección de guías y cedible 161 (gerencia, 28-nov-2026)', NOW())`, { replacements: { v: txt } });
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', :v, NOW(), NOW())`, { replacements: { v: txt } });
  console.log(`Guías y V-0008: ${txt}`);
}

// 28-nov-2026 (gerencia): revisa las FOTOS de facturas y guías ya subidas a las ventas. Si se lee con claridad que son
// la copia CEDIBLE (y si traen el acuse de recibo firmado), se reclasifican. Una vez, en segundo plano; deja la lista.
async function revisionFotosVentaV1() {
  const CLAVE = "revision_fotos_venta_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  const ia = require("./ia");
  if (!ia.iaConfigurada?.()) return;
  const DocumentoVenta = require("../models/DocumentoVenta");
  const [docs] = await sequelize.query(`SELECT d.id, d.tipo, d.folio, d.mime, d.nombre_archivo, v.numero AS venta FROM documentos_venta d JOIN ventas v ON v.id = d.venta_id
    WHERE d.tipo IN ('factura', 'guia') AND d.mime LIKE 'image/%' ORDER BY d.id LIMIT 80`);
  const norm = (f) => String(f || "").replace(/\D/g, "").replace(/^0+/, "");
  const cambios = [];
  for (const x of docs) {
    try {
      const doc = await DocumentoVenta.findByPk(x.id);
      const r = await ia.leerDocumentoSII({ buffer: Buffer.from(doc.datos), mimetype: doc.mime, originalname: doc.nombre_archivo }, "Sistema (revisión de fotos)");
      if (r.copia !== "cedible" || (doc.folio && r.folio && norm(r.folio) !== norm(doc.folio))) continue;
      const tipo = doc.tipo === "guia" ? "guia_recepcion" : "cedible";
      const firmado = !!r.acuse?.firmado;
      await doc.update({ tipo, recepcionada: firmado, recibido_por: firmado ? String(r.acuse?.nombre || "").slice(0, 150) || null : null,
        recepcion_fecha: firmado && /^\d{4}-\d{2}-\d{2}$/.test(r.acuse?.fecha || "") ? r.acuse.fecha : null, recepcion_lugar: firmado ? String(r.acuse?.recinto || "").slice(0, 150) || null : null });
      cambios.push({ venta: x.venta, folio: doc.folio, antes: x.tipo === "guia" ? "guía original" : "factura original", despues: `${tipo === "cedible" ? "factura cedible" : "guía cedible"}${firmado ? " recepcionada" : " (sin acuse firmado)"}` });
      await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'documentos_venta', :id, 'tipo', :a, :d, 'Revisión de fotos subidas (cedible / acuse de recibo)', NOW())`,
        { replacements: { id: doc.id, a: x.tipo, d: tipo } });
    } catch (e) { console.error("revisión foto", x.id, e.message); }
  }
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', :v, NOW(), NOW())`,
    { replacements: { v: JSON.stringify({ fecha: new Date().toISOString(), revisadas: docs.length, cambios }) } });
  console.log(`Revisión de fotos de ventas: ${docs.length} revisadas, ${cambios.length} reclasificadas`);
}

async function catalogoPaso7() {
  // (Ya no se normalizan las unidades al iniciar: cambiaba BOLSA, PACK o PLANCHA por SACO o PLIEGO. La unidad se guarda tal cual.)
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_catalogo_paso7'`);
  if (hecho) return;
  const [brizz] = await sequelize.query(`UPDATE proveedores SET excluido = true, motivo_exclusion = 'Es de Santiago: el flete sale más caro' WHERE nombre ILIKE 'BRIZZ%' RETURNING nombre`);
  const { recalcularDeProveedor } = require("../controllers/proveedoresController");
  for (const b of brizz) await recalcularDeProveedor(b.nombre, "Sistema", "Proveedor excluido (flete desde Santiago)");
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_catalogo_paso7', NOW()::text, NOW(), NOW())`);
}

// ID de cada cliente = unidad de compra de Mercado Público (cifras antes del primer guion del ID de la solicitud).
// Se asigna a los clientes que tienen un ID automático (P-###) cuando alguna de sus cotizaciones o ventas trae un
// ID de Mercado Público; también se completa el ID de las cotizaciones y ventas que no tenían.
async function idsDeClientes(q) {
  await q(`UPDATE cotizaciones c SET id_solicitud = l.codigo FROM licitaciones l WHERE l.cotizacion_id = c.id AND c.id_solicitud IS NULL`);
  await q(`UPDATE cotizaciones c SET id_solicitud = cl.codigo FROM clientes cl WHERE c.cliente_id = cl.id AND c.id_solicitud IS NULL AND cl.codigo IS NOT NULL AND cl.codigo <> 'P-001'`);
  await q(`UPDATE ventas v SET id_solicitud = c.id_solicitud FROM cotizaciones c WHERE v.cotizacion_id = c.id AND v.id_solicitud IS NULL AND c.id_solicitud IS NOT NULL`);
  const { asignarUnidadCliente } = require("./clientesMP");
  const [filas] = await sequelize.query(`SELECT DISTINCT ON (cliente_id) cliente_id, id_solicitud FROM (
      SELECT cliente_id, id_solicitud, "createdAt" FROM cotizaciones UNION ALL SELECT cliente_id, id_solicitud, "createdAt" FROM ventas) x
    JOIN clientes cl ON cl.id = x.cliente_id
    WHERE x.cliente_id IS NOT NULL AND x.id_solicitud ~ '^[0-9]+-[0-9]+-[A-Za-z]' AND cl.codigo ~ '^P-[0-9]+$'
    ORDER BY cliente_id, x."createdAt" DESC`);
  for (const f of filas) await asignarUnidadCliente(f.cliente_id, f.id_solicitud);
}

// Una sola vez (paso 3, nov-2026): cada venta toma su etapa según cómo va, el N° de factura que tenía pasa
// a ser una factura registrada, y se deshacen los "proyectos" que juntaban varias OC (una OC = una venta).
async function recorridoVentas() {
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_recorrido_ventas'`);
  if (hecho) return;
  await sequelize.transaction(async (t) => {
    const qt = (sql) => sequelize.query(sql, { transaction: t });
    // Facturas: el N° que estaba en "documento" queda como una factura por el total
    await qt(`INSERT INTO facturas (venta_id, numero, fecha, monto, notas, creado_por, "createdAt", "updatedAt")
      SELECT id, TRIM(documento), fecha, total, 'Traspasada del sistema anterior', creado_por, NOW(), NOW()
        FROM ventas v WHERE estado <> 'anulada' AND documento IS NOT NULL AND TRIM(documento) <> ''
         AND NOT EXISTS (SELECT 1 FROM facturas f WHERE f.venta_id = v.id)`);
    await qt(`UPDATE ventas v SET monto_facturado = s.monto,
        estado_factura = CASE WHEN s.monto >= v.total - 1 THEN 'facturada' ELSE 'parcial' END
      FROM (SELECT venta_id, SUM(monto) AS monto FROM facturas GROUP BY venta_id) s WHERE s.venta_id = v.id`);
    // Compras consolidadas de un proyecto con una sola venta: pasan a esa venta
    await qt(`UPDATE ordenes_compra o SET venta_id = p.venta_id
      FROM (SELECT proyecto_id, MIN(id) AS venta_id FROM ventas WHERE proyecto_id IS NOT NULL AND estado <> 'anulada'
             GROUP BY proyecto_id HAVING COUNT(*) = 1) p
     WHERE o.proyecto_id = p.proyecto_id AND o.venta_id IS NULL`);
    await qt(`UPDATE ventas SET proyecto_id = NULL WHERE proyecto_id IS NOT NULL`);
    await qt(`UPDATE ordenes_compra SET proyecto_id = NULL WHERE proyecto_id IS NOT NULL`);
    // Etapa según las compras: todas recibidas -> lista; con compras -> aceptada; sin compras -> registrada.
    // Las ya pagadas por el cliente se dan por entregadas.
    await qt(`UPDATE ventas v SET etapa = CASE
        WHEN v.estado_pago = 'pagada' THEN 'entregada'
        WHEN c.n > 0 AND c.n = c.recibidas THEN 'lista'
        WHEN c.n > 0 THEN 'aceptada'
        ELSE 'registrada' END,
        aceptada_fecha = CASE WHEN c.n > 0 OR v.estado_pago = 'pagada' THEN v."createdAt" END,
        lista_fecha = CASE WHEN (c.n > 0 AND c.n = c.recibidas) OR v.estado_pago = 'pagada' THEN v."updatedAt" END
      FROM (SELECT v2.id, COUNT(o.id) AS n, COUNT(o.id) FILTER (WHERE o.estado = 'recibida') AS recibidas
              FROM ventas v2 LEFT JOIN ordenes_compra o ON o.venta_id = v2.id AND o.estado <> 'anulada' GROUP BY v2.id) c
     WHERE c.id = v.id`);
    await qt(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_recorrido_ventas', NOW()::text, NOW(), NOW())`);
    console.log("✓ Ventas con etapas y facturas (recorrido nuevo)");
  });
}

// Una sola vez (decisión de gerencia, nov-2026): las cotizaciones parten de cero en N°100 en ambas empresas.
// Se conservan las de la última semana (desde el 28-10-2026) y todas las que están conectadas con algo
// (ventas, licitaciones); quedan marcadas como "anteriores". Las demás se borran, con respaldo en
// la tabla cotizaciones_eliminadas por si hubiera que recuperar alguna.
async function reinicioCotizaciones(q) {
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_cotizaciones_100'`);
  if (hecho) return;
  await sequelize.transaction(async (t) => {
    const qt = (sql) => sequelize.query(sql, { transaction: t });
    const conservar = `(c.fecha >= DATE '2026-10-28' OR c."createdAt" >= TIMESTAMP '2026-10-28'
      OR c.venta_id IS NOT NULL OR c.estado = 'aceptada'
      OR EXISTS (SELECT 1 FROM ventas v WHERE v.cotizacion_id = c.id)
      OR EXISTS (SELECT 1 FROM licitaciones l WHERE l.cotizacion_id = c.id))`;
    await qt(`CREATE TABLE IF NOT EXISTS cotizaciones_eliminadas AS SELECT * FROM cotizaciones WITH NO DATA`);
    await qt(`INSERT INTO cotizaciones_eliminadas SELECT c.* FROM cotizaciones c WHERE NOT ${conservar}`);
    const [, borradas] = await qt(`DELETE FROM cotizaciones c WHERE NOT ${conservar}`);
    await qt(`UPDATE cotizaciones SET anterior = true`);
    for (const clave of ["ultimo_numero_cotizacion", "tactics_ultimo_numero_cotizacion"]) {
      await qt(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${clave}', '99', NOW(), NOW())
        ON CONFLICT (clave) DO UPDATE SET valor = '99', "updatedAt" = NOW()`);
    }
    await qt(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_cotizaciones_100', NOW()::text, NOW(), NOW())`);
    console.log(`✓ Cotizaciones reiniciadas en N°100 (${borradas?.rowCount ?? "?"} antiguas borradas, con respaldo)`);
  });
}

// Cada cliente tiene su ID: los que no tienen quedan P-002, P-003...; el "Cliente general" es P-001
async function codigosClientes(q) {
  // Reinicio de clientes (decisión de gerencia, 10-nov-2026): se borran todos y queda solo el Cliente general con
  // el ID P-001, para volver a ingresarlos ordenados por su ID. Las cotizaciones y ventas conservan el nombre escrito.
  const [[reinicio]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_clientes_reinicio'`);
  if (!reinicio) {
    await sequelize.transaction(async (t) => {
      const tq = (s) => sequelize.query(s, { transaction: t });
      await tq(`CREATE TABLE IF NOT EXISTS clientes_eliminados AS SELECT * FROM clientes WHERE false`);
      await tq(`INSERT INTO clientes_eliminados SELECT * FROM clientes WHERE NOT (codigo IN ('CG','P-001') OR nombre ILIKE 'cliente general')`);
      await tq(`UPDATE cotizaciones SET cliente_id = NULL WHERE cliente_id IN (SELECT id FROM clientes WHERE NOT (codigo IN ('CG','P-001') OR nombre ILIKE 'cliente general'))`);
      await tq(`UPDATE ventas SET cliente_id = NULL WHERE cliente_id IN (SELECT id FROM clientes WHERE NOT (codigo IN ('CG','P-001') OR nombre ILIKE 'cliente general'))`);
      const [, r] = await tq(`DELETE FROM clientes WHERE NOT (codigo IN ('CG','P-001') OR nombre ILIKE 'cliente general')`);
      await tq(`DELETE FROM clientes WHERE id NOT IN (SELECT MIN(id) FROM clientes)`);
      await tq(`UPDATE clientes SET codigo = 'P-001'`);
      await tq(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_clientes_reinicio', '${new Date().toISOString()}', NOW(), NOW())`);
      console.log(`✓ Clientes reiniciados: ${r?.rowCount ?? "?"} borrados (respaldo en clientes_eliminados); queda Cliente general P-001`);
    });
  }
  // 10-nov-2026: el Cliente general (P-001) se editó como Ejército de Chile. Ese cliente pasa a su unidad de compra
  // 3385 (Mercado Público 3385-100-COT26) y se crea de nuevo el Cliente general P-001 para ventas al público.
  const [[ejercito]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_cliente_3385'`);
  if (!ejercito) {
    await sequelize.transaction(async (t) => {
      const tq = (s) => sequelize.query(s, { transaction: t });
      const [filas] = await tq(`SELECT id FROM clientes WHERE codigo = 'P-001' AND nombre NOT ILIKE 'cliente general'`);
      const [[ocupado]] = await tq(`SELECT COUNT(*)::int AS n FROM clientes WHERE codigo = '3385'`);
      if (filas.length && !ocupado.n) {
        const id = filas[0].id;
        await tq(`UPDATE clientes SET codigo = '3385' WHERE id = ${Number(id)}`);
        for (const tabla of ["cotizaciones", "ventas"]) await tq(`UPDATE ${tabla} SET id_solicitud = '3385' WHERE cliente_id = ${Number(id)} AND (id_solicitud IS NULL OR id_solicitud = 'P-001')`);
        console.log("✓ Cliente P-001 (Ejército) pasa a ID 3385; se crea de nuevo el Cliente general P-001");
      }
      await tq(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_cliente_3385', '${new Date().toISOString()}', NOW(), NOW())`);
    });
  }
  // Facturas ingresadas por el NETO: la venta quedaba "parcial" con lo facturado igual al neto. Se corrige la última
  // factura al total con IVA y la venta queda facturada (idempotente).
  const [netos] = await q(`SELECT v.id, v.total, v.monto_facturado FROM ventas v
    WHERE v.estado <> 'anulada' AND v.estado_factura = 'parcial' AND v.total > v.subtotal + 1 AND ABS(v.monto_facturado - v.subtotal) <= 2`);
  for (const v of netos) {
    const dif = Math.round(Number(v.total) - Number(v.monto_facturado));
    await q(`UPDATE facturas SET monto = monto + ${dif}, notas = TRIM(COALESCE(notas, '') || ' (se había ingresado el neto; corregido al total con IVA)')
      WHERE id = (SELECT id FROM facturas WHERE venta_id = ${Number(v.id)} ORDER BY fecha DESC, id DESC LIMIT 1)`);
    await q(`UPDATE ventas SET monto_facturado = total, estado_factura = 'facturada' WHERE id = ${Number(v.id)}`);
    console.log(`✓ Venta ${v.id}: factura ingresada por el neto, corregida al total con IVA`);
  }
  // Unidades que antes se cambiaban mal (BOLSA→SACO, PLANCHA→PLIEGO): se corrigen una vez según la descripción.
  // Las demás las corrige la próxima planilla que se importe (la unidad de la planilla manda).
  const [[uniHecha]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'migracion_unidades_bolsa'`);
  if (!uniHecha) {
    const reglas = [["BOLSA", "SACO", "\\mBOLSAS?\\M"], ["PLANCHA", "PLIEGO", "\\mPLANCHAS?\\M"], ["PACK", "UNIDAD", "\\m(PACK|PAQUETE)S?\\M"]];
    for (const [nueva, vieja, patron] of reglas) {
      const [filas] = await q(`UPDATE productos SET unidad = '${nueva}' WHERE unidad = '${vieja}' AND nombre ~* '${patron}' RETURNING id`);
      if (filas.length) {
        await q(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt")
          SELECT 'sistema', 'productos', id, 'unidad', '${vieja}', '${nueva}', 'Corrección de unidad (antes se cambiaba al importar)', NOW() FROM productos WHERE id IN (${filas.map((f) => Number(f.id)).join(",")})`);
        console.log(`✓ Unidad ${vieja} → ${nueva}: ${filas.length} productos`);
      }
    }
    await q(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_unidades_bolsa', '${new Date().toISOString()}', NOW(), NOW())`);
  }
  // Gerencia (11-nov-2026): eliminar el registro cargado por error (no es un producto). Si estuviera usado en algún
  // documento, solo se desactiva para no dejar líneas rotas. Queda en el registro de cambios.
  const [[elimHecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = 'eliminar_producto_liceo'`);
  if (!elimHecho) {
    const [malos] = await q(`SELECT id, codigo, nombre, categoria, precio_compra, proveedor FROM productos
      WHERE UPPER(TRIM(nombre)) LIKE 'MATERIALES DE FERRETER%PARA EL ESTABLECIMIENTO EDUCACIONAL LICEO BICENTENARIO POLIT%'`);
    for (const p of malos) {
      const [[uso]] = await q(`SELECT
        (SELECT COUNT(*) FROM cotizaciones WHERE jsonb_path_exists(items, '$[*] ? (@.producto_id == ${Number(p.id)})'))
        + (SELECT COUNT(*) FROM ventas WHERE jsonb_path_exists(items, '$[*] ? (@.producto_id == ${Number(p.id)})'))
        + (SELECT COUNT(*) FROM ordenes_compra WHERE jsonb_path_exists(items, '$[*] ? (@.producto_id == ${Number(p.id)})')) AS n`);
      const detalle = `${p.nombre} · ${p.categoria} · $${Math.round(Number(p.precio_compra) || 0)} · ${p.proveedor || ""}`.slice(0, 250);
      if (Number(uso.n) > 0) {
        await q(`UPDATE productos SET activo = false WHERE id = ${Number(p.id)}`);
        await q(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Gerencia', 'productos', ${Number(p.id)}, 'activo', 'true', 'false', 'Cargado por error (no es un producto). Usado en ${Number(uso.n)} documento(s): se desactiva en vez de eliminar', NOW())`);
        console.log(`✓ Producto ${p.id} desactivado (usado en ${uso.n} documentos)`);
      } else {
        await q(`DELETE FROM precios_proveedor WHERE producto_id = ${Number(p.id)}`);
        await q(`DELETE FROM productos WHERE id = ${Number(p.id)}`);
        await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Gerencia', 'productos', :id, 'eliminado', :antes, 'eliminado', 'Cargado por error (no es un producto). Eliminación autorizada por gerencia', NOW())`, { replacements: { id: p.id, antes: detalle } });
        console.log(`✓ Producto ${p.id} eliminado (cargado por error)`);
      }
    }
    await q(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('eliminar_producto_liceo', '${new Date().toISOString()}', NOW(), NOW())`);
  }
  // Nuestras compras a proveedores se numeran C-0001 (la OC es la del cliente)
  await q(`UPDATE ordenes_compra SET numero = 'C-' || SUBSTRING(numero FROM 4) WHERE numero LIKE 'OC-%'`);
  // Ventas y cotizaciones sin cliente (o con el general) cuyo ID empieza con la unidad de compra de un cliente:
  // se asocian a ese cliente (ej. V-0001 Regimiento Linares → Ejército de Chile 3385). Es idempotente.
  await q(`UPDATE ventas v SET cliente_id = c.id, cliente_nombre = c.nombre FROM clientes c
    WHERE c.codigo ~ '^[0-9]+$' AND SPLIT_PART(TRIM(v.id_solicitud), '-', 1) = c.codigo
      AND (v.cliente_id IS NULL OR v.cliente_id IN (SELECT id FROM clientes WHERE codigo IN ('P-001','CG')) OR v.cliente_id NOT IN (SELECT id FROM clientes))`);
  // Igual con el N° de OC de Mercado Público (su primer número también es la unidad de compra), si la venta no tiene ID
  await q(`UPDATE ventas v SET cliente_id = c.id, cliente_nombre = c.nombre, id_solicitud = COALESCE(NULLIF(TRIM(v.id_solicitud), ''), c.codigo) FROM clientes c
    WHERE c.codigo ~ '^[0-9]+$' AND v.orden_compra_cliente ~ '^[0-9]+-[0-9]+-[A-Za-z]' AND SPLIT_PART(TRIM(v.orden_compra_cliente), '-', 1) = c.codigo
      AND (v.id_solicitud IS NULL OR TRIM(v.id_solicitud) = '' OR v.id_solicitud ~ '^P-')
      AND (v.cliente_id IS NULL OR v.cliente_id IN (SELECT id FROM clientes WHERE codigo IN ('P-001','CG')) OR v.cliente_id NOT IN (SELECT id FROM clientes))`);
  await q(`UPDATE cotizaciones z SET cliente_id = c.id FROM clientes c
    WHERE c.codigo ~ '^[0-9]+$' AND SPLIT_PART(TRIM(z.id_solicitud), '-', 1) = c.codigo
      AND (z.cliente_id IS NULL OR z.cliente_id IN (SELECT id FROM clientes WHERE codigo IN ('P-001','CG')) OR z.cliente_id NOT IN (SELECT id FROM clientes))`);
  await q(`INSERT INTO clientes (codigo, nombre, tipo, "createdAt", "updatedAt")
    SELECT 'P-001', 'Cliente general', 'particular', NOW(), NOW() WHERE NOT EXISTS (SELECT 1 FROM clientes WHERE codigo = 'P-001')`);
  await q(`WITH base AS (SELECT COALESCE(MAX(SUBSTRING(codigo FROM 3)::int), 0) AS n FROM clientes WHERE codigo ~ '^P-[0-9]+$'),
    nuevos AS (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS k FROM clientes WHERE codigo IS NULL OR TRIM(codigo) = '')
    UPDATE clientes c SET codigo = 'P-' || LPAD((base.n + nuevos.k)::text, 3, '0') FROM nuevos, base WHERE c.id = nuevos.id`);
}

// Seguridad de Supabase: activa RLS (seguridad por fila) en todas las tablas, también en las que se creen después.
// Cierra el acceso público por la API de Supabase. El sistema se conecta como dueño de las tablas, al que RLS no se aplica,
// así que nada cambia para el sistema. No se crean reglas (policies) ni se usa FORCE.
async function protegerTablas(q) {
  try {
    const [sinRls] = await q(`SELECT c.relname::text AS tabla FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity AND pg_get_userbyid(c.relowner) = current_user`);
    for (const { tabla } of sinRls) await q(`ALTER TABLE public."${tabla.replace(/"/g, '""')}" ENABLE ROW LEVEL SECURITY`);
    if (sinRls.length) console.log(`✓ Seguridad por fila (RLS) activada en ${sinRls.length} tabla(s)`);
  } catch (e) {
    console.warn("⚠ No se pudo activar RLS:", e.message);
  }
}

// 29-nov-2026 (gerencia): cloro granulado N° 2163 (tambor de 50 kg, YUKON $92.353). La venta de C-0041 lo pide por kilo
// (100) y se compraron 2 tambores; la compra quedó en 2 y el costo de la venta en $92.353 por kilo (pérdida falsa de millones).
// La compra queda en 100 kg a $1.847,06 (mismo total: 2 × $92.353) y el costo de la venta por kilo. El catálogo no cambia
// (el N° 2163 es el tambor). Una sola vez y solo si todo calza; si no, no toca nada y lo anota.
async function cloroTamborV0004V1() {
  const CLAVE = "migracion_cloro_tambor_v0004_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  const OrdenCompra = require("../models/OrdenCompra");
  const Venta = require("../models/Venta");
  const Producto = require("../models/Producto");
  const { costoItems } = require("./cuadroCompra");
  const hechos = [];
  try {
    await sequelize.transaction(async (t) => {
      const o41 = await OrdenCompra.findOne({ where: { numero: "C-0041" }, transaction: t });
      const cloro = await Producto.findOne({ where: { codigo: 2163 }, transaction: t });
      const v = o41?.venta_id ? await Venta.findByPk(o41.venta_id, { transaction: t, lock: t.LOCK.UPDATE }) : null;
      if (!v || !cloro) { hechos.push("omitida: no se encontró la venta de C-0041 o el producto 2163"); return; }
      const items = [...(v.items || [])];
      const k = items.findIndex((it) => Number(it.producto_id) === cloro.id && Number(it.cantidad) >= 50);
      if (k < 0) { hechos.push("omitida: la venta no tiene el cloro N° 2163 pedido por kilo"); return; }
      const kilos = Number(items[k].cantidad);
      const ocs = await OrdenCompra.findAll({ where: { venta_id: v.id, estado: "recibida" }, transaction: t, lock: t.LOCK.UPDATE });
      let precioTambor = null; let comprados = 0;
      for (const o of ocs) {
        const j = (o.items || []).findIndex((it) => Number(it.producto_id) === cloro.id && Number(it.cantidad) > 0 && Number(it.cantidad) <= 10 && Number(it.precio) >= 20000);
        if (j < 0) continue;
        const it = o.items[j];
        precioTambor = Number(it.precio); comprados += Number(it.cantidad) * 50;
        const nuevos = o.items.map((x, n) => (n === j ? { ...x, cantidad: Number(it.cantidad) * 50, precio: Math.round(Number(it.precio) / 50 * 100) / 100, presentacion: `${it.cantidad} tambor(es) de 50 kg a $${Math.round(Number(it.precio)).toLocaleString("es-CL")}` } : x));
        await o.update({ items: nuevos }, { transaction: t, hooks: false }); // mismo total: no cambian neto, IVA ni pagos
        await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'ordenes_compra', :id, 'items', :a, :d, 'Cloro N° 2163: tambores de 50 kg pasados a kilos (gerencia, 29-nov-2026)', NOW())`,
          { replacements: { id: o.id, a: `${it.cantidad} × $${Math.round(Number(it.precio))}`, d: `${Number(it.cantidad) * 50} kg × $${(Number(it.precio) / 50).toFixed(2)}` }, transaction: t });
        hechos.push(`${o.numero}: ${it.cantidad} tambores → ${Number(it.cantidad) * 50} kg`);
      }
      const precioRef = precioTambor || (Number(items[k].costo) >= 20000 ? Number(items[k].costo) : null);
      if (!precioRef) { hechos.push("venta: el costo ya estaba por kilo (sin cambios)"); return; }
      items[k] = { ...items[k], costo: Math.round(precioRef / 50 * 100) / 100 };
      await v.update({ items, costo_total: Math.round(costoItems(items)) }, { transaction: t });
      hechos.push(`${v.numero}: costo del cloro $${Math.round(precioRef)} → $${(precioRef / 50).toFixed(2)} por kg (${kilos} kg${comprados ? `, comprados ${comprados}` : ""})`);
    });
  } catch (e) { hechos.push(`error: ${e.message}`); }
  const txt = hechos.join(" · ") || "sin cambios";
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', :v, NOW(), NOW())`, { replacements: { v: txt.slice(0, 900) } });
  await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'ventas', 0, 'cloro 2163', '', :v, 'Corrección cloro granulado: tambores de 50 kg por kilo (gerencia, 29-nov-2026)', NOW())`, { replacements: { v: txt.slice(0, 900) } });
  console.log(`Cloro tambor: ${txt}`);
}

// 29-nov-2026 (gerencia): venta de C-0041 (CYC) y C-0044 (YUKON).
//  - Ácido muriático N° 2488: se compraron 4 bidones de 5 L ($2.600 c/u = $10.400) para los 20 litros, pero quedó con el
//    precio del bidón como si fuera por litro. Queda 20 litros a $520 en la compra, en el costo de la venta y en el catálogo.
//  - Malla recoge hojas N° 2448: no vino en C-0041 (CYC); se compró en YUKON (C-0044) con otro producto. Queda como el N° 2448.
// Una sola vez y solo si todo calza; si no, no toca nada y lo anota en el registro de cambios.
async function acidoMallaC0041V1() {
  const CLAVE = "migracion_acido_malla_c0041_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  const OrdenCompra = require("../models/OrdenCompra");
  const Venta = require("../models/Venta");
  const Producto = require("../models/Producto");
  const { costoItems } = require("./cuadroCompra");
  const hechos = [];
  const anotar = (tabla, id, campo, antes, despues, motivo, t) => sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', :tabla, :id, :campo, :antes, :despues, :motivo, NOW())`,
    { replacements: { tabla, id, campo, antes: antes == null ? null : String(antes).slice(0, 480), despues: despues == null ? null : String(despues).slice(0, 480), motivo }, transaction: t });
  try {
    await sequelize.transaction(async (t) => {
      const o41 = await OrdenCompra.findOne({ where: { numero: "C-0041" }, transaction: t, lock: t.LOCK.UPDATE });
      if (!o41 || !o41.venta_id || o41.estado !== "recibida") { hechos.push("omitida: C-0041 no está recibida o no tiene venta"); return; }
      const v = await Venta.findByPk(o41.venta_id, { transaction: t, lock: t.LOCK.UPDATE });
      const acido = await Producto.findOne({ where: { codigo: 2488 }, transaction: t });
      const malla = await Producto.findOne({ where: { codigo: 2448 }, transaction: t });
      if (!v || !acido || !malla) { hechos.push("omitida: no se encontró la venta o los productos 2488 / 2448"); return; }
      let items = [...(v.items || [])];

      // --- Ácido muriático: compra C-0041 ---
      const kA = (o41.items || []).findIndex((it) => Number(it.producto_id) === acido.id);
      const itA = kA >= 0 ? o41.items[kA] : null;
      if (!itA) hechos.push("ácido: no está en C-0041 (sin cambios)");
      else if (Math.round(Number(itA.precio)) < 1000) hechos.push(`ácido: C-0041 ya tenía $${Math.round(Number(itA.precio))} por litro (sin cambios)`);
      else if (![4, 20].includes(Number(itA.cantidad))) hechos.push(`ácido: C-0041 tiene ${itA.cantidad} (no es 4 bidones ni 20 litros; sin cambios)`);
      else {
        const bidones = 4; const litros = 20;
        const precioL = Math.round(Number(itA.precio) / 5);
        const nuevos = o41.items.map((it, k) => (k === kA ? { ...it, cantidad: litros, precio: precioL, presentacion: `${bidones} bidones de 5 L a $${Math.round(Number(itA.precio)).toLocaleString("es-CL")}` } : it));
        const antes = `${itA.cantidad} × $${Math.round(Number(itA.precio))} (total C-0041 $${Math.round(Number(o41.total))})`;
        // Diferencia del neto de la línea (0 si estaban los 4 bidones; si quedaron 20 × precio del bidón, baja a lo de la factura)
        const delta = Math.round(Number(itA.cantidad) * Number(itA.precio)) - litros * precioL;
        if (delta) {
          const ivaD = Number(o41.subtotal) > 0 ? Math.round(delta * Number(o41.iva) / Number(o41.subtotal)) : Math.round(delta * 0.19);
          await OrdenCompra.quitarPagosAutomaticos(o41, t);
          await o41.reload({ transaction: t });
          await o41.update({ items: nuevos, subtotal: Number(o41.subtotal) - delta, iva: Number(o41.iva) - ivaD, total: Number(o41.total) - delta - ivaD }, { transaction: t }); // contado / crédito empresa: vuelve a quedar pagada por su total
        } else await o41.update({ items: nuevos }, { transaction: t, hooks: false });
        await o41.reload({ transaction: t });
        if (Number(o41.monto_pagado) > Number(o41.total)) await OrdenCompra.update({ monto_pagado: Number(o41.total), estado_pago: "pagada" }, { where: { id: o41.id }, transaction: t, hooks: false });
        await anotar("ordenes_compra", o41.id, "items", antes, `${litros} L × $${precioL} (total C-0041 $${Math.round(Number(o41.total))})`, "Ácido muriático N° 2488: 4 bidones de 5 L = 20 litros a $520 (gerencia, 29-nov-2026)", t);
        hechos.push(`ácido: C-0041 ${antes} → ${litros} L × $${precioL}`);
      }
      // costo de la línea del ácido en la venta
      items = items.map((it) => (Number(it.producto_id) === acido.id && Number(it.costo) >= 1000 ? { ...it, costo: Math.round(Number(it.costo) / 5), proveedor: it.proveedor || "CYC" } : it));
      // catálogo: precio CYC del N° 2488 por litro
      await sequelize.query(`UPDATE precios_proveedor SET precio = round(precio / 5), descripcion_proveedor = coalesce(descripcion_proveedor, '') || ' (bidón 5 L ÷ 5)' WHERE producto_id = ${acido.id} AND upper(trim(proveedor)) = 'CYC' AND precio >= 1000`, { transaction: t });

      // --- Malla recoge hojas: comprada en YUKON (C-0044) ---
      const o44 = await OrdenCompra.findOne({ where: { numero: "C-0044", venta_id: v.id }, transaction: t, lock: t.LOCK.UPDATE });
      const kM = o44 ? (o44.items || []).findIndex((it) => Number(it.producto_id) !== malla.id && /HOJA/i.test(it.nombre || "")) : -1;
      const yaM = o44 && (o44.items || []).some((it) => Number(it.producto_id) === malla.id);
      if (!o44) hechos.push("malla: no se encontró C-0044 de esta venta (sin cambios)");
      else if (yaM) hechos.push("malla: C-0044 ya la tenía como N° 2448");
      else if (kM < 0) hechos.push("malla: en C-0044 no hay un producto de hojas para conectar (sin cambios)");
      else {
        const itM = o44.items[kM];
        await o44.update({ items: o44.items.map((it, k) => (k === kM ? { ...it, producto_id: malla.id, codigo: malla.codigo, nombre: malla.nombre, unidad: malla.unidad, descripcion_proveedor: it.nombre } : it)) }, { transaction: t });
        items = items.map((it) => (Number(it.producto_id) === malla.id ? { ...it, proveedor: "YUKON", costo: Math.round(Number(itM.precio)) } : it));
        await anotar("ordenes_compra", o44.id, "items", itM.nombre, malla.nombre, "Malla recoge hojas N° 2448: se compró en YUKON (no vino en C-0041 CYC) (gerencia, 29-nov-2026)", t);
        hechos.push(`malla: C-0044 "${itM.nombre}" → N° 2448 a $${Math.round(Number(itM.precio))}`);
      }
      if (o44 && (o41.no_vinieron || []).some((n) => Number(n.producto_id) === malla.id) && hechos.some((h) => h.startsWith("malla: C-0044") || h.startsWith("malla: C-0044 ya"))) {
        const resto = o41.no_vinieron.filter((n) => Number(n.producto_id) !== malla.id);
        await OrdenCompra.update({ no_vinieron: resto.length ? resto : null }, { where: { id: o41.id }, transaction: t, hooks: false });
      }
      await v.update({ items, costo_total: Math.round(costoItems(items)) }, { transaction: t });
    });
    if (hechos.some((h) => h.startsWith("ácido: C-0041"))) {
      const prod = await Producto.findOne({ where: { codigo: 2488 } });
      if (prod) {
        await require("./presentaciones").aprender({ proveedor: "CYC", codigo_proveedor: null, descripcion: "ACIDO MURIATICO 5 LT", producto_id: prod.id, factor: 5, usuario: "Sistema" }).catch(() => {});
        await require("./precios").recalcular(prod, { usuario: "Sistema", motivo: "CYC ácido muriático por litro (bidón 5 L ÷ 5)" }).catch((e) => console.error("2488", e.message));
      }
    }
  } catch (e) { hechos.push(`error: ${e.message}`); }
  const txt = hechos.join(" · ") || "sin cambios";
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', :v, NOW(), NOW())`, { replacements: { v: txt.slice(0, 900) } });
  await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'ordenes_compra', 0, 'C-0041 / C-0044', '', :v, 'Corrección ácido muriático y malla recoge hojas (gerencia, 29-nov-2026)', NOW())`, { replacements: { v: txt.slice(0, 900) } });
  console.log(`Ácido / malla C-0041: ${txt}`);
}

// 29-nov-2026 (gerencia): las facturas y guías de venta que se subieron como foto (por 📥 Documentos o como respaldo) y no
// quedaron registradas se leen y se registran: factura -> se agrega a la venta (N°, fecha, monto); guía -> N° de guía.
// Estricto: la factura solo se registra si su total cabe en lo que falta facturar y el RUT del receptor no contradice al cliente.
async function documentosVentaAlDiaV1() {
  const CLAVE = "documentos_venta_al_dia_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  const ia = require("./ia");
  if (!ia.iaConfigurada?.()) return;
  const DocumentoVenta = require("../models/DocumentoVenta");
  const Venta = require("../models/Venta");
  const Factura = require("../models/Factura");
  const Cliente = require("../models/Cliente");
  const [docs] = await sequelize.query(`SELECT d.id FROM documentos_venta d JOIN ventas v ON v.id = d.venta_id
    WHERE v.estado <> 'anulada' AND (d.mime LIKE 'image/%' OR d.mime = 'application/pdf') AND (
      (d.tipo IN ('factura', 'cedible') AND NOT EXISTS (SELECT 1 FROM facturas f WHERE f.venta_id = d.venta_id AND f.tipo = 'factura'
        AND regexp_replace(f.numero, '\\D', '', 'g') <> '' AND ltrim(regexp_replace(f.numero, '\\D', '', 'g'), '0') = ltrim(regexp_replace(COALESCE(d.folio, ''), '\\D', '', 'g'), '0')))
      OR (d.tipo IN ('guia', 'guia_recepcion') AND COALESCE(v.guia_despacho, '') !~ '[0-9]')
      OR d.tipo IN ('otro', 'otro_respaldo'))
    ORDER BY d.id LIMIT 120`);
  const norm = (f) => String(f || "").replace(/\D/g, "").replace(/^0+/, "");
  const rut = (r) => String(r || "").replace(/[^0-9kK]/g, "").toUpperCase();
  const cambios = [];
  const anotar = (tabla, id, campo, antes, despues, motivo) => sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', :tabla, :id, :campo, :antes, :despues, :motivo, NOW())`,
    { replacements: { tabla, id, campo, antes: antes ?? null, despues: despues ?? null, motivo } });
  for (const { id } of docs) {
    try {
      const doc = await DocumentoVenta.findByPk(id);
      const r = await ia.leerDocumentoSII({ buffer: Buffer.from(doc.datos), mimetype: doc.mime, originalname: doc.nombre_archivo }, "Sistema (documentos de venta al día)");
      const folio = String(r.folio || "").trim();
      if (!folio || !["factura", "factura_exenta", "guia"].includes(r.tipo)) continue;
      await sequelize.transaction(async (t) => {
        const v = await Venta.findByPk(doc.venta_id, { transaction: t, lock: t.LOCK.UPDATE });
        const cedible = r.copia === "cedible";
        const firmado = !!r.acuse?.firmado;
        const fecha = /^\d{4}-\d{2}-\d{2}$/.test(r.fecha || "") ? r.fecha : null;
        const tipoDoc = r.tipo === "guia" ? (cedible || firmado ? "guia_recepcion" : "guia") : cedible ? "cedible" : "factura";
        if (r.tipo !== "guia") {
          const cli = v.cliente_id ? await Cliente.findByPk(v.cliente_id, { transaction: t }) : null;
          if (r.rut_receptor && cli?.rut && rut(r.rut_receptor) !== rut(cli.rut)) { cambios.push({ venta: v.numero, folio, antes: "foto", despues: "no registrada: el RUT no es del cliente" }); return; }
          const existe = await Factura.findOne({ where: { numero: folio, tipo: "factura" }, transaction: t });
          if (existe && existe.venta_id !== v.id) { cambios.push({ venta: v.numero, folio, antes: "foto", despues: "no registrada: la factura está en otra venta" }); return; }
          if (!existe) {
            const falta = Math.round(Number(v.total) - Number(v.nc_total || 0) - Number(v.monto_facturado || 0));
            const total = Math.round(Number(r.total) || 0);
            if (!(total > 0) || total > falta + 2) { cambios.push({ venta: v.numero, folio, antes: "foto", despues: `no registrada: total $${total} y falta facturar $${falta}` }); return; }
            const f = await Factura.create({ venta_id: v.id, numero: folio, fecha: fecha || new Date().toISOString().slice(0, 10), monto: total, notas: "Registrada desde la foto subida (puesta al día)", creado_por: "Sistema" }, { transaction: t });
            await require("../controllers/ventasController").recalcularFacturas(v, t);
            await anotar("facturas", f.id, "numero", null, folio, `${v.numero}: factura registrada desde la foto subida (${cedible ? "cedible" : "original"})`);
            cambios.push({ venta: v.numero, folio, antes: "solo foto", despues: `factura registrada $${total.toLocaleString("es-CL")}` });
          }
        } else if (!/\d/.test(v.guia_despacho || "")) {
          await v.update({ guia_despacho: folio, ...(v.forma_entrega === "factura" || !v.forma_entrega ? { forma_entrega: "guia_factura" } : {}) }, { transaction: t });
          await anotar("ventas", v.id, "guia_despacho", null, folio, `${v.numero}: N° de guía desde la foto subida`);
          cambios.push({ venta: v.numero, folio, antes: "solo foto", despues: "N° de guía registrado" });
        }
        await doc.update({ tipo: tipoDoc, folio, fecha: doc.fecha || fecha, recepcionada: firmado || doc.recepcionada,
          recibido_por: firmado ? String(r.acuse?.nombre || "").slice(0, 150) || doc.recibido_por : doc.recibido_por,
          recepcion_fecha: firmado && /^\d{4}-\d{2}-\d{2}$/.test(r.acuse?.fecha || "") ? r.acuse.fecha : doc.recepcion_fecha,
          recepcion_lugar: firmado ? String(r.acuse?.recinto || "").slice(0, 150) || doc.recepcion_lugar : doc.recepcion_lugar }, { transaction: t });
      });
    } catch (e) { console.error("documento de venta al día", id, e.message); }
  }
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', :v, NOW(), NOW())`,
    { replacements: { v: JSON.stringify({ fecha: new Date().toISOString(), revisadas: docs.length, cambios }) } });
  console.log(`Documentos de venta al día: ${docs.length} revisados, ${cambios.length} con cambios`);
}

// 29-nov-2026 (gerencia): una venta puede llevar varias guías. Las que quedaron escritas juntas ("185 y 186") se separan: "185, 186".
async function guiasSeparadasV1(q) {
  const [[hecho]] = await q(`SELECT valor FROM parametros WHERE clave = 'migracion_guias_separadas_v1'`);
  if (hecho) return;
  const { guiasDe, textoGuias } = require("./respaldoVenta");
  const [ventas] = await q(`SELECT id, numero, guia_despacho FROM ventas WHERE guia_despacho ~ '[0-9]+[^0-9]+[0-9]+'`);
  const cambios = [];
  for (const v of ventas) {
    const nuevo = textoGuias(guiasDe(v.guia_despacho));
    if (nuevo === v.guia_despacho) continue;
    await sequelize.query(`UPDATE ventas SET guia_despacho = :g WHERE id = :id`, { replacements: { g: nuevo, id: v.id } });
    await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'ventas', :id, 'guia_despacho', :a, :d, 'Varias guías por venta: se separan (gerencia, 29-nov-2026)', NOW())`, { replacements: { id: v.id, a: v.guia_despacho, d: nuevo } });
    cambios.push(`${v.numero}: "${v.guia_despacho}" → ${nuevo}`);
  }
  if (cambios.length) console.log(`Guías separadas: ${cambios.join(" · ")}`);
  await q(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('migracion_guias_separadas_v1', '${new Date().toISOString()}', NOW(), NOW())`);
}

// 29-nov-2026 (gerencia): el escobillón N° 2449 de la V-0004 llegó en la factura Yukon (C-0044). La orden en borrador
// que se creó después solo con ese producto (C-0101) sobra: se descarta. Solo borradores con únicamente ese producto. Una vez.
async function escobillonV0004V1() {
  const CLAVE = "migracion_escobillon_v0004_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  const OrdenCompra = require("../models/OrdenCompra");
  const Venta = require("../models/Venta");
  const Producto = require("../models/Producto");
  const { estadoLineas } = require("./cuadroCompra");
  const hechos = [];
  try {
    await sequelize.transaction(async (t) => {
      const o44 = await OrdenCompra.findOne({ where: { numero: "C-0044" }, transaction: t });
      const v = o44?.venta_id ? await Venta.findByPk(o44.venta_id, { transaction: t }) : null;
      const esc = await Producto.findOne({ where: { codigo: 2449 }, transaction: t });
      if (!v || !esc) { hechos.push("omitida: no está la venta de C-0044 o el producto 2449"); return; }
      const ocs = await OrdenCompra.findAll({ where: { venta_id: v.id }, transaction: t, lock: t.LOCK.UPDATE });
      const tiene = (o) => (o.items || []).some((it) => Number(it.producto_id) === esc.id && Number(it.cantidad) > 0);
      if (!ocs.some((o) => o.estado === "recibida" && tiene(o))) { hechos.push("omitida: el escobillón no está en una compra recibida"); return; }
      const sobran = ocs.filter((o) => o.estado === "borrador" && (o.items || []).length && (o.items || []).every((it) => Number(it.producto_id) === esc.id));
      const quedan = ocs.filter((o) => o.estado !== "anulada" && !sobran.includes(o));
      const antes = estadoLineas(v.items || [], quedan);
      const lineas = (v.items || []).map((it, n) => n).filter((n) => Number(v.items[n].producto_id) === esc.id);
      if (!sobran.length) { hechos.push("omitida: no hay borrador solo con el escobillón"); return; }
      if (!lineas.every((n) => antes[n].estado === "comprado")) { hechos.push(`omitida: sin el borrador el escobillón no queda completo (${lineas.map((n) => `línea ${n + 1}: recibido ${antes[n].recibido} de ${antes[n].necesita}`).join(", ")})`); return; }
      for (const o of sobran) {
        await o.update({ estado: "anulada", notas: [o.notas, "Descartada: el escobillón llegó en la factura Yukon (gerencia, 29-nov-2026)"].filter(Boolean).join(" · ") }, { transaction: t, hooks: false });
        await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'ordenes_compra', :id, 'estado', 'borrador', 'anulada', 'V-0004: escobillón N° 2449 ya recibido en compra Yukon', NOW())`, { replacements: { id: o.id }, transaction: t });
        hechos.push(`${o.numero} descartada`);
      }
      lineas.forEach((n) => hechos.push(`línea ${n + 1}: comprado`));
    });
  } catch (e) { hechos.push(`error: ${e.message}`); }
  console.log(`Escobillón V-0004: ${hechos.join(" · ") || "sin cambios"}`);
  await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'parametros', 0, 'migracion', NULL, :d, 'Escobillón V-0004', NOW())`, { replacements: { d: hechos.join(" · ").slice(0, 900) || "sin cambios" } });
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', '${new Date().toISOString()}', NOW(), NOW())`);
}

// 29-nov-2026 (gerencia): ventas que quedaron "productos listos" y después se deshizo la factura de una de sus compras
// (ej. Acenor, Muni de Curicó): si les faltan productos y no tienen factura emitida, vuelven a "En compra". Una vez.
async function listasDeshechasV1() {
  const CLAVE = "migracion_listas_deshechas_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  let vuelven = [];
  try {
    const [regs] = await sequelize.query(`SELECT folio, proveedor, ordenes, creados FROM registros_factura WHERE deshecho_en IS NOT NULL`);
    const { volverAEnCompra } = require("./registroFactura");
    for (const r of regs) {
      const ids = [...(r.ordenes || []), ...((r.creados || {}).ordenes || [])];
      if (ids.length) vuelven = vuelven.concat(await volverAEnCompra(ids, `se deshizo la factura ${r.folio} de ${r.proveedor}`, "Sistema"));
    }
  } catch (e) { console.error("listas deshechas", e.message); }
  if (vuelven.length) console.log(`✓ Vuelven a En compra (faltan productos): ${vuelven.join(", ")}`);
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', '${new Date().toISOString()}', NOW(), NOW())`);
}

// Gastos de ventas ya anuladas: pasan a gastos generales como pérdida (gerencia, 10-dic-2026)
async function gastosVentasAnuladasV1() {
  const CLAVE = "migracion_gastos_ventas_anuladas_v1";
  const [[hecho]] = await sequelize.query(`SELECT valor FROM parametros WHERE clave = '${CLAVE}'`);
  if (hecho) return;
  const Venta = require("../models/Venta");
  const { gastosAPerdida } = require("./ventaAnulada");
  const hechos = [];
  try {
    const anuladas = await Venta.findAll({ where: { estado: "anulada" } });
    for (const v of anuladas) {
      const r = await sequelize.transaction((t) => gastosAPerdida(v, t));
      if (r.n) hechos.push(`${v.numero}: ${r.n} gasto(s) $${Math.round(r.total)}`);
    }
  } catch (e) { console.error("gastos de ventas anuladas", e.message); return; }
  if (hechos.length) {
    console.log(`✓ Gastos de ventas anuladas a gastos generales: ${hechos.join(" · ")}`);
    await sequelize.query(`INSERT INTO registro_cambios (usuario, tabla, registro_id, campo, antes, despues, motivo, "createdAt") VALUES ('Sistema', 'gastos', 0, 'venta_id', NULL, :d, 'Gastos de ventas anuladas pasan a gastos generales (pérdida)', NOW())`, { replacements: { d: hechos.join(" · ").slice(0, 900) } });
  }
  await sequelize.query(`INSERT INTO parametros (clave, valor, "createdAt", "updatedAt") VALUES ('${CLAVE}', '${new Date().toISOString()}', NOW(), NOW())`);
}

module.exports = { migrar };
