const router = require("express").Router();
const { soloAdmin } = require("../middlewares/auth");
const { handler } = require("../services/erp");
const { getParametros, setParametros } = require("../services/parametros");

router.get("/", handler(async (req, res) => res.json({ ok: true, data: await getParametros() })));
router.put("/", soloAdmin, handler(async (req, res) => res.json({ ok: true, data: await setParametros(req.body || {}) })));

// GET /api/parametros/consumo — Configuración → "Consumo del sistema" (gerencia)
router.get("/consumo", soloAdmin, handler(async (req, res) => {
  const p = await getParametros();
  const sequelize = require("../../config/database");
  const inicioMes = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" }).slice(0, 8) + "01";
  const [filas] = await sequelize.query(`SELECT tipo, COUNT(*)::int AS n FROM auditoria_ia WHERE "createdAt" >= :d GROUP BY tipo`, { replacements: { d: inicioMes } });
  const mp = filas.filter((f) => f.tipo === "relevancia_mercado_publico").reduce((s, f) => s + f.n, 0);
  res.json({ ok: true, data: {
    mp_automatico: p.mp_automatico === "si", mantener_despierto: p.mantener_despierto === "si",
    mp_ultima_sincronizacion: p.mp_ultima_sincronizacion || null,
    ia_mes: { total: filas.reduce((s, f) => s + f.n, 0), mercado_publico: mp, documentos: filas.reduce((s, f) => s + f.n, 0) - mp },
    respaldo: { correo: p.respaldo_email || process.env.SMTP_USER || null, ultimo: p.ultimo_respaldo || null },
  } });
}));

module.exports = router;
