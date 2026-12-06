// Cola de precios por revisar (gerencia): alzas, bajas fuertes, precios dudosos, primeros precios y productos creados
// desde facturas. No vence: cada uno queda hasta que se marca revisado, se confirma un precio o se deja en pendiente.
const sequelize = require("../../config/database");

const CAMPOS = ["alza", "baja", "precio_dudoso", "precio_nuevo", "creado"];
const RESUELVE = ["alza_revisada", "confirmado"];
const TIPO = { alza: "Alza", baja: "Baja fuerte", precio_dudoso: "Precio dudoso", precio_nuevo: "Precio nuevo", creado: "Producto nuevo" };

async function preciosPorRevisar({ desde } = {}) {
  const { getParametros } = require("./parametros");
  const params = await getParametros();
  const inicio = /^\d{4}-\d{2}-\d{2}$/.test(desde || "") ? desde : /^\d{4}-\d{2}-\d{2}$/.test(params.revision_precios_desde || "") ? params.revision_precios_desde : "2026-11-01";
  // Último aviso de cada producto, sin una revisión (o confirmación) posterior
  const [rows] = await sequelize.query(`
    SELECT DISTINCT ON (r.registro_id) r.id, r.registro_id AS producto_id, r.campo, r.antes, r.despues, r.motivo, r."createdAt" AS fecha, r.usuario,
      p.codigo, p.nombre, p.unidad, p.precio_compra::float AS vigente, p.proveedor AS proveedor_vigente,
      (SELECT COUNT(*)::int FROM registro_cambios c WHERE c.tabla = 'productos' AND c.registro_id = r.registro_id AND c.campo IN (:campos) AND c."createdAt" >= :inicio
        AND NOT EXISTS (SELECT 1 FROM registro_cambios y WHERE y.tabla = 'productos' AND y.registro_id = c.registro_id AND y.campo IN (:resuelve) AND y."createdAt" > c."createdAt")) AS avisos
    FROM registro_cambios r JOIN productos p ON p.id = r.registro_id
    WHERE r.tabla = 'productos' AND r.campo IN (:campos) AND r."createdAt" >= :inicio
      AND (r.campo <> 'creado' OR r.motivo ILIKE 'Desde %')
      AND NOT EXISTS (SELECT 1 FROM registro_cambios x WHERE x.tabla = 'productos' AND x.registro_id = r.registro_id AND x.campo IN (:resuelve) AND x."createdAt" > r."createdAt")
    ORDER BY r.registro_id, r."createdAt" DESC`, { replacements: { campos: CAMPOS, resuelve: RESUELVE, inicio } });
  // Pendientes: el último "pendiente" de cada producto sin revisión posterior
  const [pend] = await sequelize.query(`SELECT DISTINCT ON (registro_id) registro_id, campo, motivo, usuario, "createdAt" FROM registro_cambios
    WHERE tabla = 'productos' AND campo IN ('precio_pendiente', 'precio_pendiente_quitado', 'alza_revisada', 'confirmado') ORDER BY registro_id, "createdAt" DESC`);
  const pendiente = new Map(pend.filter((x) => x.campo === "precio_pendiente").map((x) => [x.registro_id, { nota: x.motivo, por: x.usuario, fecha: x.createdAt }]));
  const items = rows.map((r) => ({ ...r, tipo: TIPO[r.campo] || r.campo, antes: Math.round(Number(r.antes) || 0), despues: Math.round(Number(r.despues) || 0),
    pct: Number(r.antes) > 0 ? Math.round((Number(r.despues) / Number(r.antes) - 1) * 100) : null, pendiente: pendiente.get(r.producto_id) || null }))
    .sort((a, b) => (!!a.pendiente - !!b.pendiente) || String(b.fecha).localeCompare(String(a.fecha)));
  return { desde: inicio, items, total: items.length, pendientes: items.filter((x) => x.pendiente).length };
}

module.exports = { preciosPorRevisar, CAMPOS };
