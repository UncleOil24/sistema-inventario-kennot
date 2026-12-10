// Venta anulada: sus gastos (flete, mano de obra, etc.) ya se pagaron y no se recuperan.
// Pasan a gastos generales como pérdida, con el N° de la venta para saber de dónde vienen.
const Gasto = require("../models/Gasto");

const origenPerdida = (numero) => `Pérdida · venta ${numero} anulada`;

async function gastosAPerdida(v, t) {
  const gs = await Gasto.findAll({ where: { venta_id: v.id }, transaction: t });
  let total = 0;
  for (const g of gs) {
    total += Number(g.monto) || 0;
    const desc = String(g.descripcion || "").startsWith("Pérdida") ? g.descripcion : `Pérdida por venta ${v.numero} anulada · ${g.descripcion || "gasto"}`;
    await g.update({ venta_id: null, empresa: g.empresa || v.empresa || null, descripcion: desc.slice(0, 250), origen: origenPerdida(v.numero).slice(0, 150) }, { transaction: t });
  }
  return { n: gs.length, total };
}

module.exports = { gastosAPerdida, origenPerdida };
