const router = require("express").Router();
const multerRespaldo = require("multer")({ storage: require("multer").memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const { soloAdmin, permite } = require("../middlewares/auth");
const comercial = permite("comercial");
const operativo = permite("operativo");
const c = require("../controllers/ventasController");

router.get("/", c.getVentas);
router.get("/facturas/lista", c.listarFacturas);
router.get("/agrupar/datos", operativo, c.agruparDatos);
router.post("/solicitud-cotizacion", operativo, c.solicitudCotizacion);
router.post("/agrupar/excel", operativo, c.agruparExcel);
router.post("/agrupar/ordenes", operativo, c.agruparOrdenes);
router.get("/revision-documentos", c.revisionDocumentos);
router.get("/libro-documentos", c.libroDocumentos);
router.get("/:id", c.getVenta);
router.post("/", comercial, c.crearVenta);
router.post("/desde-cotizacion/:id", comercial, c.ventaDesdeCotizacion);
router.put("/:id/datos", comercial, c.actualizarDatos);
router.get("/:id/anulacion", c.resumenAnulacion);
router.post("/:id/anular", soloAdmin, c.anularVenta);
router.post("/:id/a-inventario", soloAdmin, c.aInventario);
router.get("/:id/libres", c.libresVenta);
router.post("/:id/sobra-a-bodega", soloAdmin, c.sobraABodega);
router.post("/:id/conectar-libre", operativo, c.conectarLibre);
router.post("/:id/cobros", soloAdmin, c.registrarCobro); // cobros: Finanzas
// Qué comprar y a quién: lo gestiona Operativo
router.get("/:id/cuadro-compra", operativo, c.getCuadroCompra);
router.get("/:id/interna-simple", c.internaSimple);
router.get("/:id/buscar-precio", operativo, c.buscarPrecio);
router.post("/:id/precio-linea", operativo, c.precioLinea);
router.post("/:id/linea-comprada", operativo, c.lineaComprada);
router.post("/:id/respaldo", permite("comercial", "operativo"), multerRespaldo.single("archivo"), c.subirRespaldo);
router.post("/:id/cambiar-producto", permite("comercial", "operativo"), c.cambiarProducto);
router.post("/:id/cambiar-proveedor", operativo, c.cambiarProveedorLinea);
router.post("/:id/generar-ordenes", operativo, c.generarOrdenes);
router.post("/:id/asignar", operativo, c.asignarProveedores);
router.post("/:id/stock", operativo, c.marcarStock);
router.post("/:id/crear-orden", operativo, c.crearOrdenVenta);
router.post("/:id/descartar-borradores", operativo, c.descartarBorradores);
router.get("/:id/pedido", operativo, c.pedidoExcel);
router.get("/:id/cuadro-excel", operativo, c.cuadroExcel);
// Recorrido: Operativo acepta y confirma (productos listos), Comercial factura, Operativo despacha y entrega
router.post("/:id/aceptar", operativo, c.aceptarVenta);
router.post("/:id/confirmar", operativo, c.confirmarVenta);
router.post("/:id/facturas", comercial, c.agregarFactura);
router.post("/:id/facturas/cerrar", comercial, c.cerrarFacturacion);
const sii = require("../controllers/siiController");
const subirSII = require("multer")({ storage: require("multer").memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
router.get("/:id/sii", sii.ficha);
router.post("/:id/sii/leer", permite("comercial", "operativo"), subirSII.single("archivo"), sii.leer);
router.post("/:id/sii/leer-bandeja", permite("comercial", "operativo"), sii.leerBandeja);
router.post("/:id/sii/registrar", permite("comercial", "operativo"), sii.registrar);
router.post("/:id/oc", permite("comercial", "operativo"), subirSII.single("archivo"), sii.cargarOC);
router.post("/:id/sii/modo", permite("comercial", "operativo"), sii.guardarModo);
router.get("/:id/documentos/:docId", sii.descargar);
router.delete("/:id/facturas/:facturaId", soloAdmin, c.quitarFactura); // los demás lo solicitan a gerencia
router.post("/:id/despachar", operativo, c.despacharVenta);
router.post("/:id/entregar", operativo, c.entregarVenta);
router.post("/:id/salida", operativo, c.salidaVenta);
router.put("/:id/forma-entrega", operativo, c.cambiarFormaEntrega);
router.post("/:id/avisos", c.avisoVenta);
router.put("/:id/documentos/:docId", permite("comercial", "operativo"), c.editarDocumento);
router.post("/:id/retroceder", soloAdmin, c.retrocederEtapa);
router.post("/:id/cierre-gerencia", soloAdmin, c.cierreGerencia);
router.put("/:id/fecha", soloAdmin, c.cambiarFecha);

module.exports = router;
