const router = require("express").Router();
const { soloAdmin, permite } = require("../middlewares/auth");
// Comercial solo consulta el avance de las compras; las gestiona Operativo. Los pagos son de Finanzas (gerencia).
const operativo = permite("operativo");
const c = require("../controllers/ordenesCompraController");

const fc = require("../controllers/facturaCompraController");
const subirFactura = require("multer")({ storage: require("multer").memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
router.post("/factura/leer", operativo, subirFactura.single("archivo"), fc.leer);
router.post("/factura/archivo", operativo, subirFactura.single("archivo"), fc.archivoPendiente);
router.post("/factura/registrar", operativo, fc.registrarFactura);
router.post("/factura/gasto", operativo, fc.registrarGasto);
router.post("/factura/manual", operativo, fc.compraManual);
router.get("/gastos/:gastoId/documento", operativo, fc.descargarGasto);
router.get("/registros", operativo, fc.verRegistro);
router.post("/registros/:id/deshacer", soloAdmin, fc.deshacerRegistro);
router.get("/:id/documentos/:docId", fc.descargar);
router.post("/:id/adjuntar", operativo, subirFactura.single("archivo"), c.adjuntarArchivo);
router.post("/:id/unir", soloAdmin, c.unirCompras);
router.post("/:id/volver-pedida", operativo, c.volverPedida);
router.get("/panel", c.panel);
router.get("/revision", c.revision);
router.get("/", c.getOrdenes);
router.get("/:id", c.getOrden);
router.post("/", operativo, c.crearOrden);
router.put("/:id", operativo, c.actualizarOrden);
router.put("/:id/venta", operativo, c.asignarVenta);
router.get("/:id/repartir", operativo, c.datosRepartir);
router.post("/:id/repartir", operativo, c.repartir);
router.put("/:id/factura", operativo, c.registrarFactura);
router.post("/:id/recibir", operativo, c.recibirOrden);
router.post("/:id/linea/:k", soloAdmin, c.modificarLinea); // los demás lo solicitan a gerencia
router.post("/:id/anular", operativo, c.anularOrden); // borradores: Operativo; enviadas/recibidas: solo gerencia (controlador)
router.post("/:id/nota-credito", operativo, c.notaCreditoCompra);
router.delete("/:id/nota-credito/:ncId", soloAdmin, c.quitarNotaCreditoCompra);
router.post("/:id/pagos", soloAdmin, c.registrarPago);
router.delete("/:id", soloAdmin, c.eliminarOrden);

module.exports = router;
