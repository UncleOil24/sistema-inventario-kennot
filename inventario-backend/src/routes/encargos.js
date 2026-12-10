const router = require("express").Router();
const { soloAdmin } = require("../middlewares/auth");
const c = require("../controllers/encargosController");

router.get("/", c.listar);
router.get("/actividad", soloAdmin, c.verActividad);
router.post("/", soloAdmin, c.crear);
router.post("/:id/hecho", c.hecho);
router.post("/:id/visto", soloAdmin, c.visto);
router.delete("/:id", soloAdmin, c.eliminar);

module.exports = router;
