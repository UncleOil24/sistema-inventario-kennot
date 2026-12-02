const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");

// Inventario (bodega de MATERIALES; no confundir con 📥 Documentos): ajustes a mano de gerencia
// (stock inicial, conteo físico, pérdida o merma). cantidad + entra / - sale; costo_unit neto.
const AjusteInventario = sequelize.define("AjusteInventario", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  producto_id: { type: DataTypes.INTEGER, allowNull: false },
  fecha: { type: DataTypes.DATEONLY, allowNull: false, defaultValue: DataTypes.NOW },
  cantidad: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
  costo_unit: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
  motivo: { type: DataTypes.STRING(255), allowNull: true },
  creado_por: { type: DataTypes.STRING(150), allowNull: true },
}, { tableName: "ajustes_inventario", timestamps: true });

module.exports = AjusteInventario;
