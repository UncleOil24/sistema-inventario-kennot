// Documentos y datos de cada empresa (Kenott, Tactics) para postular a licitaciones
const router = require("express").Router();
const { permite, firma } = require("../middlewares/auth");
const { handler, ErrorNegocio } = require("../services/erp");
const DocumentoEmpresa = require("../models/DocumentoEmpresa");
const Parametro = require("../models/Parametro");

const EMPRESAS = ["kenott", "tactics"];
const subir = require("multer")({ storage: require("multer").memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// GET /api/empresa/documentos?empresa=kenott
router.get("/documentos", handler(async (req, res) => {
  const where = EMPRESAS.includes(req.query.empresa) ? { empresa: req.query.empresa } : {};
  res.json({ ok: true, data: await DocumentoEmpresa.findAll({ where, attributes: { exclude: ["datos"] }, order: [["empresa", "ASC"], ["nombre", "ASC"]] }) });
}));

// POST /api/empresa/documentos  (archivo, empresa, nombre, vence)
router.post("/documentos", permite("comercial"), subir.single("archivo"), handler(async (req, res) => {
  const empresa = req.body.empresa;
  const nombre = String(req.body.nombre || "").trim();
  if (!EMPRESAS.includes(empresa)) throw new ErrorNegocio("Elige la empresa");
  if (!nombre) throw new ErrorNegocio("Escribe qué documento es (ej. Patente comercial)");
  if (!req.file) throw new ErrorNegocio("Adjunta el archivo");
  const vence = /^\d{4}-\d{2}-\d{2}$/.test(req.body.vence || "") ? req.body.vence : null;
  // Si ya existe uno con el mismo nombre, se reemplaza (queda la versión nueva)
  const previo = await DocumentoEmpresa.findOne({ where: { empresa, nombre } });
  const datos = { empresa, nombre: nombre.slice(0, 200), vence, nombre_archivo: req.file.originalname.slice(0, 200), mime: req.file.mimetype || "application/octet-stream", bytes: req.file.size, datos: req.file.buffer, creado_por: firma(req) };
  const d = previo ? await previo.update(datos) : await DocumentoEmpresa.create(datos);
  res.status(201).json({ ok: true, data: { id: d.id, empresa: d.empresa, nombre: d.nombre, vence: d.vence, nombre_archivo: d.nombre_archivo } });
}));

// GET /api/empresa/documentos/:id/archivo
router.get("/documentos/:id/archivo", handler(async (req, res) => {
  const d = await DocumentoEmpresa.findByPk(req.params.id);
  if (!d) throw new ErrorNegocio("Documento no encontrado", 404);
  res.setHeader("Content-Type", d.mime);
  res.setHeader("Content-Disposition", `${req.query.ver ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(d.nombre_archivo)}`);
  res.send(d.datos);
}));

router.delete("/documentos/:id", permite("comercial"), handler(async (req, res) => {
  await DocumentoEmpresa.destroy({ where: { id: req.params.id } });
  res.json({ ok: true });
}));

// Datos de la empresa para rellenar anexos (razón social, RUT, giro, dirección, representante, banco…)
const CAMPOS = ["razon_social", "rut", "giro", "direccion", "comuna", "telefono", "email", "representante", "rut_representante", "banco", "tipo_cuenta", "numero_cuenta"];
router.get("/datos/:empresa", handler(async (req, res) => {
  if (!EMPRESAS.includes(req.params.empresa)) throw new ErrorNegocio("Empresa no válida");
  const p = await Parametro.findByPk(`datos_empresa_${req.params.empresa}`);
  let d = {}; try { d = p ? JSON.parse(p.valor) : {}; } catch { d = {}; }
  res.json({ ok: true, data: d });
}));
router.put("/datos/:empresa", permite("comercial"), handler(async (req, res) => {
  if (!EMPRESAS.includes(req.params.empresa)) throw new ErrorNegocio("Empresa no válida");
  const d = {}; for (const c of CAMPOS) d[c] = String(req.body?.[c] ?? "").trim().slice(0, 200);
  await Parametro.upsert({ clave: `datos_empresa_${req.params.empresa}`, valor: JSON.stringify(d) });
  res.json({ ok: true, data: d });
}));

module.exports = router;
