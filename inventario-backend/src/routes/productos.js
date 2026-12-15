const router = require("express").Router();
const { soloAdmin, permite } = require("../middlewares/auth");
const catalogoPrecios = permite("comercial", "operativo");
const c = require("../controllers/productosController");

router.get("/", c.getProductos);
router.get("/categorias", c.getCategorias);
router.get("/resumen", c.getResumen);
router.get("/llenados", c.getLlenados);
router.get("/similares", c.getSimilares);
router.get("/unidades", c.getUnidades);
router.get("/exportar/para-cotizar", c.exportarParaCotizar);
router.get("/exportar/consolidado", catalogoPrecios, c.exportarConsolidado);
router.get("/exportar/planilla", soloAdmin, c.exportarPlanilla);
router.get("/repetidos", soloAdmin, c.getRepetidos);
router.get("/revisar-unidades", soloAdmin, c.getRevisarUnidades);
router.get("/precios-por-revisar", soloAdmin, c.preciosPorRevisarCtrl);
router.post("/revisar-precios", soloAdmin, c.revisarPrecios);
router.get("/ultimos", soloAdmin, c.getUltimos);
router.put("/precios/:id", soloAdmin, c.corregirPrecio);
router.get("/:id", c.getProducto);
router.post("/", c.crearProducto);
router.put("/:id/nombre", c.corregirNombre);
router.put("/:id", soloAdmin, c.actualizarProducto); // editar el catálogo: solo gerencia
router.delete("/:id", soloAdmin, c.eliminarProducto);
router.post("/:id/fusionar", soloAdmin, c.fusionar);
router.post("/corregir-unidades", soloAdmin, c.corregirUnidades);

// Precios (encargado de precios = admin)
router.get("/:id/precios", catalogoPrecios, c.getPrecios);
router.post("/:id/precios", soloAdmin, c.agregarPrecio); // precio a mano: solo gerencia (los documentos de proveedores entran por /ia y compras)
router.post("/:id/confirmar", soloAdmin, c.confirmarPrecio);
router.post("/:id/desconfirmar", soloAdmin, c.desconfirmarPrecio);
router.post("/:id/alza-revisada", soloAdmin, c.alzaRevisada);
router.post("/:id/precio-pendiente", soloAdmin, c.precioPendiente);

module.exports = router;
