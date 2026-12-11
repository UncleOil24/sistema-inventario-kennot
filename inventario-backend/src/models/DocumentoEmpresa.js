const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");

// Documentos de cada empresa que piden las licitaciones (patente, Ley Karin, programa de integridad, vigencia…):
// se suben una vez y se usan en cada ficha de licitación
const DocumentoEmpresa = sequelize.define("DocumentoEmpresa", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  empresa: { type: DataTypes.STRING(20), allowNull: false }, // kenott | tactics
  nombre: { type: DataTypes.STRING(200), allowNull: false }, // ej. "Patente comercial"
  vence: { type: DataTypes.DATEONLY, allowNull: true },
  nombre_archivo: { type: DataTypes.STRING(200), allowNull: false },
  mime: { type: DataTypes.STRING(100), allowNull: false },
  bytes: { type: DataTypes.INTEGER, allowNull: true },
  datos: { type: DataTypes.BLOB("long"), allowNull: false },
  creado_por: { type: DataTypes.STRING(120), allowNull: true },
}, { tableName: "documentos_empresa", indexes: [{ fields: ["empresa"] }] });

module.exports = DocumentoEmpresa;
