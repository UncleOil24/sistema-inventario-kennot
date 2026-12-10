// Encargos de gerencia y registro de actividad de las áreas (qué hace cada usuario, para gerencia)
const { firma } = require("../middlewares/auth");

// Deja anotado lo que hizo un usuario (entró, cotizó, postuló, marcó…). Nunca detiene la acción si falla.
async function actividad(req, texto, { tipo = null, ref = null } = {}) {
  try {
    // Solo lo que hacen las áreas (Comercial, Operativo): lo de gerencia no cuenta como producción
    if (!req?.usuario || ["admin", "gerencia", "finanzas"].includes(req.usuario.rol)) return;
    await require("../models/RegistroCambio").create({
      usuario: firma(req), tabla: "actividad", registro_id: Number.isInteger(Number(ref)) && ref != null ? Number(ref) : null,
      campo: String(req.usuario.rol || "").slice(0, 60), antes: tipo, despues: ref != null ? String(ref).slice(0, 200) : null, motivo: String(texto).slice(0, 2000),
    });
  } catch (e) { console.error("actividad", e.message); }
}

// Cuando el área hace lo encargado (marca la cotización, revisa la oportunidad…) el encargo queda hecho solo
async function cerrarEncargos(tipo, ref, respuesta, req) {
  try {
    const Encargo = require("../models/Encargo");
    const pend = await Encargo.findAll({ where: { tipo, ref_id: String(ref), estado: "pendiente" } });
    for (const e of pend) await e.update({ estado: "hecho", respuesta: String(respuesta).slice(0, 2000), hecho_por: req ? firma(req) : "Sistema", hecho_en: new Date(), visto: false });
  } catch (e) { console.error("encargos", e.message); }
}

// Aviso informativo de un área a gerencia (no es un encargo): "Comercial cambió un producto en la cotización N°…"
async function avisarGerencia(req, { tipo, ref, referencia, texto }) {
  try {
    if (!req?.usuario || ["admin", "gerencia"].includes(req.usuario.rol)) return;
    await require("../models/Encargo").create({ area: req.usuario.rol === "operativo" ? "operativo" : "comercial", tipo, ref_id: ref != null ? String(ref) : null,
      referencia: String(referencia || "").slice(0, 250) || null, mensaje: "Aviso", estado: "hecho", respuesta: String(texto).slice(0, 2000),
      creado_por: firma(req), hecho_por: firma(req), hecho_en: new Date(), visto: false, aviso: true });
  } catch (e) { console.error("aviso gerencia", e.message); }
}

module.exports = { actividad, cerrarEncargos, avisarGerencia };
