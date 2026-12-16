const router = require("express").Router();
const { permite } = require("../middlewares/auth");
const c = require("../controllers/mercadoPublicoController");

router.get("/licitaciones", c.listar);
router.get("/licitaciones/:codigo", c.detalle);
router.put("/licitaciones/:codigo", c.actualizar);
router.post("/licitaciones/:codigo/postular", permite("comercial"), c.postular);
router.delete("/licitaciones/:codigo/postular", permite("comercial"), c.deshacerPostulacion);
router.post("/sincronizar", permite("comercial"), c.sincronizar);
router.post("/traer", permite("comercial"), c.traer);
router.post("/licitaciones/:codigo/refrescar", c.refrescar);
router.get("/trabajo/:id", c.trabajo);
// Ficha de licitación: archivos (bases, anexos, preguntas, oferta)
const subir = require("multer")({ storage: require("multer").memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 8 } });
router.get("/licitaciones/:codigo/archivos", c.listarArchivos);
router.post("/licitaciones/:codigo/archivos", permite("comercial"), subir.array("archivos", 8), c.subirArchivos);
router.post("/licitaciones/:codigo/analizar", permite("comercial"), c.reanalizar);
router.get("/archivos/:id", c.verArchivo);
router.delete("/archivos/:id", permite("comercial"), c.borrarArchivo);
router.post("/archivos/:id/rellenar", permite("comercial"), c.rellenarAnexo);
router.post("/licitaciones/:codigo/documentos/revisar", permite("comercial"), subir.array("archivos", 8), c.revisarDocumentos);
router.post("/licitaciones/:codigo/documentos/revisar-todos", permite("comercial"), c.revisarTodos);
router.get("/licitaciones/:codigo/carpeta", c.carpeta);

module.exports = router;
