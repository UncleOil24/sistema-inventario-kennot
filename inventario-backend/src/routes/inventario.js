const router = require("express").Router();
const { handler, ErrorNegocio } = require("../services/erp");
const { firma, soloAdmin, permite } = require("../middlewares/auth");
const Producto = require("../models/Producto");
const Ajuste = require("../models/AjusteInventario");
const { existencias, movimientos } = require("../services/inventario");

router.use(permite("operativo"));

// GET /api/inventario  → productos con movimientos: stock, costo promedio y valor (bodega de materiales)
router.get("/", handler(async (req, res) => {
  const ex = await existencias();
  const ps = ex.size ? await Producto.findAll({ where: { id: [...ex.keys()] }, attributes: ["id", "codigo", "nombre", "unidad", "categoria"], raw: true }) : [];
  const data = ps.map((p) => ({ ...p, ...ex.get(p.id) })).sort((a, b) => (b.stock > 0) - (a.stock > 0) || String(a.nombre).localeCompare(String(b.nombre)));
  res.json({ ok: true, data });
}));

// GET /api/inventario/:productoId/movimientos
router.get("/:productoId/movimientos", handler(async (req, res) => {
  res.json({ ok: true, data: await movimientos([Number(req.params.productoId)]) });
}));

// POST /api/inventario/ajuste  { producto_id, cantidad (+/-), costo_unit, motivo }   (gerencia)
router.post("/ajuste", soloAdmin, handler(async (req, res) => {
  const b = req.body || {};
  const p = await Producto.findByPk(Number(b.producto_id));
  if (!p) throw new ErrorNegocio("Producto no encontrado", 404);
  const cantidad = Number(b.cantidad);
  if (!cantidad) throw new ErrorNegocio("Indica la cantidad (+ entra, − sale)");
  if (!String(b.motivo || "").trim()) throw new ErrorNegocio("Indica el motivo (stock inicial, conteo, merma…)");
  const a = await Ajuste.create({ producto_id: p.id, cantidad, costo_unit: Number(b.costo_unit) > 0 ? Number(b.costo_unit) : null, motivo: String(b.motivo).trim().slice(0, 250), fecha: b.fecha || new Date(), creado_por: firma(req) });
  res.status(201).json({ ok: true, data: a });
}));

module.exports = router;
