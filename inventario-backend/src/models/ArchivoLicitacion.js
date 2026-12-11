const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");

// Archivos de una licitación: bases, anexos (para rellenar), preguntas del foro y lo que se adjunta a la oferta
const ArchivoLicitacion = sequelize.define("ArchivoLicitacion", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  codigo: { type: DataTypes.STRING(40), allowNull: false },
  tipo: { type: DataTypes.STRING(15), allowNull: false, defaultValue: "bases" }, // bases | anexo | preguntas | oferta
  nombre_archivo: { type: DataTypes.STRING(200), allowNull: false },
  mime: { type: DataTypes.STRING(100), allowNull: false },
  bytes: { type: DataTypes.INTEGER, allowNull: true },
  datos: { type: DataTypes.BLOB("long"), allowNull: false },
  creado_por: { type: DataTypes.STRING(120), allowNull: true },
}, { tableName: "archivos_licitacion", indexes: [{ fields: ["codigo"] }] });

module.exports = ArchivoLicitacion;
