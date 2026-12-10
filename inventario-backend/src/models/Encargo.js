const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");

// Encargos de gerencia a un área (ej. Comercial): "revisa el estado de esta cotización", "evalúa esta oportunidad",
// "haz seguimiento al pago de este cliente". El área lo ve en su Inicio; al hacerlo (o al marcar la cotización /
// oportunidad) queda hecho y gerencia recibe el aviso.
const Encargo = sequelize.define("Encargo", {
  area: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "comercial" }, // comercial | operativo
  tipo: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "libre" }, // cotizacion | licitacion | venta | libre
  ref_id: { type: DataTypes.STRING(40), allowNull: true }, // id de la cotización o venta, o código de la licitación
  referencia: { type: DataTypes.STRING(250), allowNull: true }, // texto: "Cot. 105 · Gendarmería Talca"
  mensaje: { type: DataTypes.TEXT, allowNull: false },
  estado: { type: DataTypes.STRING(15), allowNull: false, defaultValue: "pendiente" }, // pendiente | hecho
  respuesta: { type: DataTypes.TEXT, allowNull: true },
  creado_por: { type: DataTypes.STRING(150), allowNull: true },
  hecho_por: { type: DataTypes.STRING(150), allowNull: true },
  hecho_en: { type: DataTypes.DATE, allowNull: true },
  visto: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // gerencia ya vio que se hizo
  aviso: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // aviso informativo del área a gerencia (ej. cambió un producto)
}, { tableName: "encargos", indexes: [{ fields: ["estado"] }, { fields: ["tipo", "ref_id"] }] });

module.exports = Encargo;
