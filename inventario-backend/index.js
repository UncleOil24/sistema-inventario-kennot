// El servidor trabaja en hora de Chile (Render corre en UTC): fechas por defecto, "hoy" y meses del Inicio.
require("./src/services/nombresArchivo"); // nombres de archivo con tildes (antes de cargar las rutas)
process.env.TZ = process.env.TZ || "America/Santiago";
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");

const sequelize = require("./config/database");
require("./src/models/Producto");
require("./src/models/SolicitudGerencia");
require("./src/models/Encargo");
require("./src/models/ArchivoLicitacion");
require("./src/models/DocumentoEmpresa");
require("./src/models/Cotizacion");
require("./src/models/Cliente");
require("./src/models/Proveedor");
require("./src/models/OrdenCompra");
require("./src/models/RegistroFactura");
require("./src/models/NotaCreditoCompra");
require("./src/models/Venta");
require("./src/models/DocumentoVenta");
require("./src/models/HistorialVenta");
require("./src/models/RespaldoCatalogo");
require("./src/models/DocumentoCargado");
require("./src/models/EquivalenciaProveedor");
require("./src/models/DocumentoCompra");
require("./src/models/DocumentoBandeja");
require("./src/models/Pago");
require("./src/models/Usuario");
require("./src/models/PrecioProveedor");
require("./src/models/Parametro");
require("./src/models/Gasto");
require("./src/models/AjusteInventario");
require("./src/models/RegistroCambio");
require("./src/models/AuditoriaIA");
require("./src/models/Licitacion");
require("./src/models/Factura");

const productosRoutes = require("./src/routes/productos");
const cotizacionesRoutes = require("./src/routes/cotizaciones");
const clientesRoutes = require("./src/routes/Clientes");
const proveedoresRoutes = require("./src/routes/proveedores");
const ordenesCompraRoutes = require("./src/routes/ordenesCompra");
const ventasRoutes = require("./src/routes/ventas");
const pagosRoutes = require("./src/routes/pagos");
const dashboardRoutes = require("./src/routes/dashboard");
const finanzasRoutes = require("./src/routes/finanzas");
const authRoutes = require("./src/routes/auth");
const usuariosRoutes = require("./src/routes/usuarios");
const preciosRoutes = require("./src/routes/precios");
const gastosRoutes = require("./src/routes/gastos");
const parametrosRoutes = require("./src/routes/parametros");
const iaRoutes = require("./src/routes/ia");
const mercadoPublicoRoutes = require("./src/routes/mercadoPublico");
const respaldoRoutes = require("./src/routes/respaldo");
const tareasRoutes = require("./src/routes/tareas");
const { migrar } = require("./src/services/migracion");
const { requiereAuth } = require("./src/middlewares/auth");
const { crearAdminInicial } = require("./src/controllers/authController");

const app = express();
const INICIO = new Date().toISOString(); // cuándo arrancó esta versión (para ver si Render ya publicó)
const PORT = process.env.PORT || 3001;

app.use(helmet());
app.use(cors({
  origin: process.env.FRONTEND_URL || "*",
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"],
  exposedHeaders: ["X-Token-Nuevo", "Content-Disposition"],
}));
app.use(morgan("dev"));
// La API no se guarda en la caché del navegador (evita respuestas 304 con cabeceras viejas, como un token vencido)
app.use("/api", (req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
app.use(express.json({ limit: "5mb" }));
// Render está detrás de un proxy: así req.ip es la IP real del cliente
app.set("trust proxy", 1);

app.get("/", (req, res) => {
  res.json({ ok: true, message: "InventarioSys API corriendo", version: "3.0.0-ventas", commit: (process.env.RENDER_GIT_COMMIT || "").slice(0, 7) || null, desde: INICIO, sesiones: require("./src/middlewares/auth").ESTADO_SESION, duracion: require("./src/middlewares/auth").DURACION_SESION });
});

// Para saber si el servidor está despierto (público, sin datos)
app.get("/api/salud", (req, res) => res.json({ ok: true, hora: new Date().toISOString() }));
// Render duerme el servidor tras 15 min sin visitas: se visita a sí mismo cada 10 min para que no se pegue al volver a usarlo
// Solo si gerencia lo dejó Activado (Configuración → Consumo del sistema) y en horario: 8:00 a 21:00, lunes a sábado (Chile)
if (process.env.RENDER_EXTERNAL_URL) {
  setInterval(async () => {
    try {
      const ahora = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Santiago" }));
      const h = ahora.getHours(); const dia = ahora.getDay();
      if (dia === 0 || h < 8 || h >= 21) return;
      const p = await require("./src/services/parametros").getParametros();
      if (p.mantener_despierto !== "si") return;
      fetch(`${process.env.RENDER_EXTERNAL_URL}/api/salud`).catch(() => {});
    } catch { /* sin efecto */ }
  }, 10 * 60e3);
}

// Login es público; todo lo demás bajo /api exige sesión
app.use("/api/auth", authRoutes);
app.use("/api/tareas", tareasRoutes); // tareas programadas (públicas, sin efecto si no corresponde)
app.use("/api", requiereAuth);
app.use("/api", require("./src/services/cacheInicio").invalidarAlEscribir);
app.use("/api/usuarios", usuariosRoutes);
app.use("/api/productos", productosRoutes);
app.use("/api/cotizaciones", cotizacionesRoutes);
app.use("/api/clientes", clientesRoutes);
app.use("/api/proveedores", proveedoresRoutes);
app.use("/api/ordenes-compra", ordenesCompraRoutes);
app.use("/api/ventas", ventasRoutes);
app.use("/api/pagos", pagosRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/finanzas", finanzasRoutes);
app.use("/api/precios", preciosRoutes);
app.use("/api/respaldo", require("./src/routes/respaldo"));
app.use("/api/gastos", gastosRoutes);
app.use("/api/parametros", parametrosRoutes);
app.use("/api/ia", iaRoutes);
app.use("/api/bandeja", require("./src/routes/bandeja"));
app.use("/api/solicitudes", require("./src/routes/solicitudes"));
app.use("/api/encargos", require("./src/routes/encargos"));
app.use("/api/empresa", require("./src/routes/empresa"));
app.use("/api/inventario", require("./src/routes/inventario"));
app.use("/api/mercado-publico", mercadoPublicoRoutes);
app.use("/api/respaldo", respaldoRoutes);

app.use((req, res) => {
  res.status(404).json({ ok: false, error: `Ruta no encontrada: ${req.method} ${req.path}` });
});

app.use((err, req, res, next) => {
  console.error(err.message);
  if (err.code === "LIMIT_FILE_SIZE") return res.status(400).json({ ok: false, error: "El archivo es demasiado grande" });
  res.status(err.status || 500).json({ ok: false, error: err.message });
});

const start = async () => {
  try {
    await sequelize.authenticate();
    console.log("✓ Base de datos conectada");
    await sequelize.sync({ alter: true });
    console.log("✓ Modelos sincronizados");
    await migrar();
    await crearAdminInicial();
    app.listen(PORT, () => {
      console.log(`✓ Servidor corriendo en http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error("✗ Error al conectar BD:", err.message);
    process.exit(1);
  }
};

start();