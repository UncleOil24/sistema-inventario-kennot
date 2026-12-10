const router = require("express").Router();
const { soloAdmin } = require("../middlewares/auth");
const { getDashboard, getReportes, getPeriodo, getComprasMes } = require("../controllers/dashboardController");

router.get("/", getDashboard);
router.get("/reportes", soloAdmin, getReportes);
router.get("/periodo", soloAdmin, getPeriodo);
router.get("/compras-mes", soloAdmin, getComprasMes);

module.exports = router;
