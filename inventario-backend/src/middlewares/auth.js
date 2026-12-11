const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const Usuario = require("../models/Usuario");

// El secreto debe venir de Render (JWT_SECRET). Si falta, se deriva uno FIJO de la conexión a la base
// (que ya es secreta y no cambia): así las sesiones no se cierran cada vez que el servidor reinicia.
const SECRETO = process.env.JWT_SECRET || (() => {
  console.warn("⚠ JWT_SECRET no está definido: se usa uno derivado de la base de datos (estable entre reinicios)");
  const base = process.env.DATABASE_URL || process.env.DB_PASSWORD || "";
  return base ? crypto.createHash("sha256").update(`kentacs-jwt:${base}`).digest("hex") : crypto.randomBytes(48).toString("hex");
})();
// Duración de la sesión: "12h", "1d"… Un número solo (ej. "12") se toma como horas, no como milisegundos
const DURACION = (() => { const d = String(process.env.JWT_DURACION || "12h").trim(); return /^\d+$/.test(d) ? `${d}h` : d; })();
const ESTADO_SESION = process.env.JWT_SECRET ? "fijas (JWT_SECRET)" : "fijas (derivadas de la base; conviene definir JWT_SECRET en Render)";

const firmarToken = (usuario) => jwt.sign({ sub: usuario.id, v: usuario.token_version }, SECRETO, { expiresIn: DURACION });

// Exige sesión válida. Carga el usuario desde la BD en cada request para que
// desactivar a alguien o cambiarle el rol tenga efecto inmediato.
const requiereAuth = async (req, res, next) => {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return res.status(401).json({ ok: false, error: "Debes iniciar sesión" });
    let payload;
    try {
      payload = jwt.verify(token, SECRETO);
    } catch {
      return res.status(401).json({ ok: false, error: "Sesión expirada, vuelve a iniciar sesión" });
    }
    const usuario = await Usuario.findByPk(payload.sub);
    if (!usuario || !usuario.activo) return res.status(401).json({ ok: false, error: "Usuario no autorizado" });
    if ((payload.v ?? 0) !== usuario.token_version) {
      return res.status(401).json({ ok: false, error: "Tu contraseña cambió, vuelve a iniciar sesión" });
    }
    req.usuario = usuario;
    // Sesión deslizante: mientras se trabaja, el token se renueva (cada 30 min) y no se corta a media tarea
    if (payload.iat && Date.now() / 1000 - payload.iat > 30 * 60) res.setHeader("X-Token-Nuevo", firmarToken(usuario));
    next();
  } catch (err) {
    next(err);
  }
};

// Roles por departamento. "admin" y "gerencia" ven y hacen todo.
//   comercial  -> Dpto. 1 (licitaciones, cotizaciones, ventas, facturación, clientes, catálogo)
//   operativo  -> Dpto. 2 (ventas por ejecutar, compras, proveedores, despachos)
//   usuario    -> rol antiguo: como comercial, pero sin ver costos
const esGerencia = (req) => ["admin", "gerencia"].includes(req.usuario?.rol);
const esAdmin = esGerencia; // nombre antiguo: "ve todo" (márgenes, utilidades, configuración)
const tieneRol = (req, ...roles) => esGerencia(req) || roles.includes(req.usuario?.rol);
// Costos de compra y proveedores (catálogo, cotizaciones): todos menos el rol antiguo "usuario"
const veCostos = (req) => tieneRol(req, "comercial", "operativo");

// Quién hizo algo, con su área: "Nicol Orellana (Comercial)". Así se distingue cuando gerencia cubre a otro departamento.
const AREA = { admin: "Gerencia", gerencia: "Gerencia", comercial: "Comercial", operativo: "Operativo", usuario: "Comercial" };
const firma = (req) => (req.usuario ? `${req.usuario.nombre} (${AREA[req.usuario.rol] || req.usuario.rol})`.slice(0, 100) : "Sistema");
const permite = (...roles) => (req, res, next) => {
  if (!tieneRol(req, ...roles)) return res.status(403).json({ ok: false, error: "Tu departamento no tiene acceso a esta acción" });
  next();
};
const soloAdmin = permite(); // solo gerencia
const soloGerencia = soloAdmin;

module.exports = { ESTADO_SESION, DURACION_SESION: DURACION, firma, AREA, firmarToken, requiereAuth, soloAdmin, soloGerencia, esAdmin, esGerencia, tieneRol, veCostos, permite };
