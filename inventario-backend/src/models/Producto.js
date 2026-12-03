const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");

// Catálogo. El precio de compra vigente, el proveedor principal y las opciones 2 y 3
// los calcula services/precios.js a partir del historial (tabla precios_proveedor).
// Los precios de venta (convenio / particular) NO se guardan: se calculan con los
// márgenes de la tabla parametros.
const Producto = sequelize.define("Producto", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  codigo: { type: DataTypes.INTEGER, allowNull: true }, // N° de la planilla consolidada
  nombre: { type: DataTypes.STRING(255), allowNull: false, validate: { notEmpty: true } }, // descripción estándar
  categoria: { type: DataTypes.STRING(100), allowNull: false, defaultValue: "General" },
  unidad: { type: DataTypes.STRING(50), allowNull: false, defaultValue: "UNIDAD" },
  // Contenido por envase: cuántas unidades trae lo que se vende (ej. caja de 1.000 grapas = 1000). Vacío = se vende suelto.
  contenido: { type: DataTypes.INTEGER, allowNull: true },
  formato_de: { type: DataTypes.INTEGER, allowNull: true }, // mismo producto en otro formato (ej. por metro / rollo 25 m / rollo 100 m): N° base del grupo
  activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  en_planilla: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // vino de la planilla consolidada

  // --- Precio vigente ---
  precio_compra: { type: DataTypes.DECIMAL(12, 2), allowNull: true, defaultValue: 0 }, // neto
  proveedor: { type: DataTypes.STRING(255), allowNull: true }, // proveedor principal
  contacto: { type: DataTypes.STRING(255), allowNull: true },
  fecha_precio: { type: DataTypes.DATEONLY, allowNull: true },
  opcion2_proveedor: { type: DataTypes.STRING(255), allowNull: true },
  opcion2_precio: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  opcion2_fecha: { type: DataTypes.DATEONLY, allowNull: true },
  opcion3_proveedor: { type: DataTypes.STRING(255), allowNull: true },
  opcion3_precio: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  opcion3_fecha: { type: DataTypes.DATEONLY, allowNull: true },
  revisar: { type: DataTypes.TEXT, allowNull: true }, // avisos (columna REVISAR)
  confirmado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  // Datos técnicos (M16, sobre todo EPP): las licitaciones los piden
  certificacion: { type: DataTypes.STRING(255), allowNull: true }, // ej. "ISP, NCh 461"
  ficha_tecnica: { type: DataTypes.STRING(500), allowNull: true }, // enlace a la ficha técnica (PDF)
  modelo_equivalente: { type: DataTypes.STRING(255), allowNull: true }, // ej. "tipo MSA V-Gard"
  fusionado_en: { type: DataTypes.INTEGER, allowNull: true }, // si se fusionó con otro producto (M9), su id
  fecha_confirmado: { type: DataTypes.DATE, allowNull: true }, // momento en que se confirmó

  // Columnas antiguas: ya no se usan (sin control de stock). Se conservan para no borrar datos.
  precio_venta: { type: DataTypes.DECIMAL(12, 2), allowNull: true, defaultValue: 0 },
  stock: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  stock_minimo: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
}, {
  tableName: "productos",
  timestamps: true,
  indexes: [{ name: "productos_codigo_idx", fields: ["codigo"] }],
});

module.exports = Producto;
