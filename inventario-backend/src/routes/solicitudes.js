const router = require("express").Router();
const { soloAdmin } = require("../middlewares/auth");
const c = require("../controllers/solicitudesController");
router.get("/", c.listar);
router.post("/", c.crear);
router.post("/:id/resolver", soloAdmin, c.resolver);
router.post("/:id/visto", c.visto);
module.exports = router;
