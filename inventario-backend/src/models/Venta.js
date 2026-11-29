const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");

// Estados: emitida | anulada
// Pago: pendiente | parcial | pagada
// Etapa (recorrido de la venta, una OC = una venta):
//   registrada (Comercial la ingresa) -> aceptada (Operativo la toma y compra) -> lista (llegaron los productos)
//   -> despachada -> entregada.   La facturación va aparte: estado_factura sin_factura | parcial | facturada
const ETAPAS = ["registrada", "aceptada", "lista", "despachada", "entregada"];
const Venta = sequelize.define("Venta", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  numero: { type: DataTypes.STRING(20), allowNull: true },
  cliente_id: { type: DataTypes.INTEGER, allowNull: true },
  cliente_nombre: { type: DataTypes.STRING(255), allowNull: true },
  cotizacion_id: { type: DataTypes.INTEGER, allowNull: true },
  proyecto_id: { type: DataTypes.INTEGER, allowNull: true }, // obsoleto (los proyectos que agrupaban OC se eliminaron)
  empresa: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "kenott" }, // kenott | tactics
  id_solicitud: { type: DataTypes.STRING(60), allowNull: true }, // ID del cliente o de la solicitud (viene de la cotización)
  orden_compra_cliente: { type: DataTypes.STRING(60), allowNull: true }, // N° OC que envía el cliente
  oc_pendiente: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  // Detalle de la OC del cliente leído de su PDF (para facturar según la OC): { numero, fecha, lineas: [{ descripcion, cantidad, unidad, precio_neto, total_neto }], neto }
  oc_detalle: { type: DataTypes.JSONB, allowNull: true },
  factura_segun: { type: DataTypes.STRING(15), allowNull: true }, // cotizacion | oc  (elegido en Copiar al SII) // se sabe que viene la OC, pero aún no llega
  fecha: { type: DataTypes.DATEONLY, allowNull: false, defaultValue: DataTypes.NOW },
  fecha_vencimiento: { type: DataTypes.DATEONLY, allowNull: true },
  // Plazo de pago (se copia del cliente): el vencimiento se cuenta desde la factura o desde la recepción conforme
  plazo_pago_dias: { type: DataTypes.INTEGER, allowNull: true },
  base_vencimiento: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "factura" },
  documento: { type: DataTypes.STRING(255), allowNull: true }, // N° de las facturas (resumen; el detalle está en "facturas")
  etapa: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "registrada" },
  aceptada_fecha: { type: DataTypes.DATE, allowNull: true },
  aceptada_por: { type: DataTypes.STRING(100), allowNull: true },
  lista_fecha: { type: DataTypes.DATE, allowNull: true },
  lista_por: { type: DataTypes.STRING(100), allowNull: true },
  despacho_fecha: { type: DataTypes.DATEONLY, allowNull: true },
  guia_despacho: { type: DataTypes.STRING(60), allowNull: true },
  despacho_por: { type: DataTypes.STRING(100), allowNull: true },
  entrega_fecha: { type: DataTypes.DATEONLY, allowNull: true },
  recibido_por: { type: DataTypes.STRING(150), allowNull: true }, // quién recibió en el cliente
  // Cómo se entrega: factura (sin guía) | guia_factura | guia (factura después). Vacío = según tenga guía o no
  forma_entrega: { type: DataTypes.STRING(20), allowNull: true },
  modo_salida: { type: DataTypes.STRING(10), allowNull: true }, // despacho | retiro
  // Avisos de documentos que gerencia quitó: [{ clave, motivo, por, fecha }]
  avisos_quitados: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  nc_total: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 }, // notas de crédito emitidas (con IVA): rebajan lo que debe el cliente
  cierre: { type: DataTypes.JSONB, allowNull: true }, // ficha de cierre al quedar completada
  cierre_gerencia: { type: DataTypes.JSONB, allowNull: true }, // { por, fecha, nota } revisión final de gerencia (venta terminada)
  estado_factura: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "sin_factura" },
  factura_cerrada: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // Comercial dio la facturación por completa aunque el monto no calce
  monto_facturado: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  estado: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "emitida" },
  motivo_anulacion: { type: DataTypes.STRING(255), allowNull: true },
  anulada_por: { type: DataTypes.STRING(100), allowNull: true }, // "Nombre (Área)"
  anulada_fecha: { type: DataTypes.DATE, allowNull: true },
  // items: [{ producto_id, nombre, unidad, cantidad, precio, costo, proveedor }]
  // "costo" y "proveedor" se copian de la cotización (o del catálogo si es venta directa)
  items: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  subtotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  iva: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  total: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  costo_total: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  monto_pagado: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  estado_pago: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "pendiente" },
  notas: { type: DataTypes.TEXT, allowNull: true },
  creado_por: { type: DataTypes.STRING(100), allowNull: true }, // nombre del usuario que lo registró
}, {
  tableName: "ventas",
  timestamps: true,
  indexes: [{ name: "ventas_numero_uq", unique: true, fields: ["numero"] }],
});

module.exports = Venta;
module.exports.ETAPAS = ETAPAS;
