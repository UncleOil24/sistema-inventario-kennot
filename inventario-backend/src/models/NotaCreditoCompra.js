const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");

// Nota de crédito de un proveedor sobre una compra (devolución, descuento, error de precio): rebaja lo que se le
// debe y el IVA crédito del mes de la nota.
const NotaCreditoCompra = sequelize.define("NotaCreditoCompra", {
  orden_id: { type: DataTypes.INTEGER, allowNull: false },
  folio: { type: DataTypes.STRING(40), allowNull: false },
  fecha: { type: DataTypes.DATEONLY, allowNull: false },
  empresa: { type: DataTypes.STRING(20), allowNull: true },
  neto: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  iva: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  total: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  motivo: { type: DataTypes.STRING(250), allowNull: true },
  creado_por: { type: DataTypes.STRING(120), allowNull: true },
}, { tableName: "notas_credito_compra", timestamps: true, indexes: [{ fields: ["orden_id"] }] });

module.exports = NotaCreditoCompra;
