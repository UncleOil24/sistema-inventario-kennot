const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");

// Solicitudes a gerencia: Comercial y Operativo no anulan ni deshacen; lo piden con un motivo y gerencia aprueba
// (el sistema ejecuta la acción) o rechaza.
const SolicitudGerencia = sequelize.define("SolicitudGerencia", {
  // anular_venta | retroceder_venta | quitar_factura_venta | anular_compra | deshacer_registro | quitar_nc_compra | eliminar_gasto | otro
  accion: { type: DataTypes.STRING(30), allowNull: false },
  venta_id: { type: DataTypes.INTEGER, allowNull: true },
  orden_id: { type: DataTypes.INTEGER, allowNull: true },
  referencia: { type: DataTypes.STRING(120), allowNull: true }, // texto: "V-0010", "C-0021 · factura 42699"
  datos: { type: DataTypes.JSONB, allowNull: true }, // { registro_id, factura_id, nc_id, gasto_id }
  motivo: { type: DataTypes.TEXT, allowNull: false },
  estado: { type: DataTypes.STRING(15), allowNull: false, defaultValue: "pendiente" }, // pendiente | aprobada | rechazada | error
  solicitado_por: { type: DataTypes.STRING(150), allowNull: true },
  solicitado_rol: { type: DataTypes.STRING(20), allowNull: true },
  resuelto_por: { type: DataTypes.STRING(150), allowNull: true },
  resuelto_en: { type: DataTypes.DATE, allowNull: true },
  respuesta: { type: DataTypes.TEXT, allowNull: true },
  visto: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // quien pidió ya vio el resultado
}, { tableName: "solicitudes_gerencia", indexes: [{ fields: ["estado"] }, { fields: ["venta_id"] }, { fields: ["orden_id"] }] });

module.exports = SolicitudGerencia;
