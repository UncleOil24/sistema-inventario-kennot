// Parámetros editables desde Configuración. Los márgenes NO van escritos en el código.
const Parametro = require("../models/Parametro");

const DEFAULTS = {
  margen_convenio: "30",          // % sobre el precio de compra
  margen_particular: "50",        // % sobre el precio de compra
  ultimo_numero_cotizacion: "0",  // la próxima cotización usa el siguiente número
  validez_cotizacion_dias: "30",
  // --- Finanzas y Control (decisiones de gerencia, 5-nov-2026) ---
  saldo_minimo_caja_kenott: "5200000",
  saldo_minimo_caja_tactics: "5200000",
  iva_dia_pago: "20",                 // el IVA se paga a más tardar este día del mes siguiente
  regimen_kenott: "Pro Pyme Transparente (14 D N°8) – microempresa",
  regimen_tactics: "Pro Pyme Transparente (14 D N°8) – microempresa",
  margen_minimo: "23.1",              // % sobre el neto: bajo esto la venta se marca (equivale a compra × 1,30)
  dias_aviso_vencimiento: "5",        // aviso a Comercial antes de que venza una factura
  dias_aviso_pago_proveedor: "5",     // aviso a Finanzas antes de que venza la factura de un proveedor
  // IVA mensual por empresa (Finanzas fase 2). El remanente de crédito fiscal se arrastra mes a mes desde "iva_desde";
  // el de partida lo informa el contador (el del último F29 antes de usar el sistema). Nunca se compensa entre empresas.
  iva_desde: "2026-10",
  iva_remanente_kenott: "0",
  iva_remanente_tactics: "0",
  iva_pagos: "{}",
  catalogo_ultima_descarga: "",
  mp_consultas: "",
  planilla_version: "71",                   // consultas a Mercado Público del día y último bloqueo (lo escribe el sistema)       // fecha de la última descarga del consolidado (para marcar los cambios)                    // {"kenott:2026-10": {fecha, monto, folio, por}} — F29 pagados
  // Plazo de entrega que se imprime en las condiciones comerciales (se puede cambiar en cada cotización)
  plazo_entrega: "02 días hábiles una vez aceptada la propuesta y emitida la orden de compra",
  meses_precio_antiguo: "6",
  vigencia_cotizacion_dias: "5",    // si la cotización del proveedor no dice hasta cuándo vale        // un precio más viejo que esto se marca para volver a cotizar
  dias_seguimiento: "5",            // días sin respuesta para llamar al cliente
  // Consumo del sistema (gerencia, 29-nov-2026): botones Activado / Pausado
  mp_automatico: "no",              // "si": revisa Mercado Público solo (11:00 y 16:00) con IA y manda el resumen
  mantener_despierto: "si",         // "si": el servidor no se duerme de 8:00 a 21:00, lunes a sábado
  respaldo_email: "",               // a dónde llega el respaldo semanal
  ultimo_respaldo: "",
  mp_palabras: "ferreteria, materiales de construccion, materiales construccion, cemento, pintura, gasfiteria, electricidad, electrico, herramientas, maderas, madera, fierro, mantencion, mantenimiento, reparacion, aseo y ornato, articulos de ferreteria, insumos de construccion, candados, cerrajeria, tuberia, pvc, ceramica, sanitario",
  flete_km: "700",                 // flete estimado por km recorrido (licitaciones con varios lugares de entrega)
  flete_parada: "5000",             // flete estimado por cada lugar de entrega
  mp_radio_km: "150",              // además, comunas de O'Higgins y Ñuble a menos de estos km de Talca (0 = no)
  mp_regiones: "Maule",             // separadas por coma; vacío = todo Chile
  mp_compra_agil: "1",              // revisar también Compra Ágil (además de licitaciones)
  mp_monto_minimo: "1000000",
  mp_relevancia_minima: "65",       // % de calce con el catálogo (Claude) para mostrar un proceso       // se ignoran procesos con monto informado menor a esto
  // Organismos que van primero (basta con una parte del nombre, sin tildes)
  mp_prioridad: "municipalidad de yerbas buenas, municipalidad de linares, municipalidad de san javier, municipalidad de curico, municipalidad de longavi, ejercito, regimiento, gendarmeria, carabineros, universidad de talca, universidad catolica del maule, gobierno regional del maule, serviu, vialidad, direccion de arquitectura, delegacion presidencial",
  mp_excluir_organismos: "municipalidad de talca",
  // Si el NOMBRE del proceso tiene alguna de estas, se descarta sola (se puede recuperar en "Descartadas")
  mp_excluir_palabras: "multiparametro, equipo medico, equipos medicos, insumos medicos, insumos clinicos, medicamento, farmaco, dental, odontolog, laboratorio clinico, alimento, alimentacion, colacion, pasaje, alojamiento, hospedaje, capacitacion, curso, consultoria, asesoria, publicidad, arriendo de vehiculo, transporte de pasajeros, combustible, coffee, banqueteria",
  mp_ca_ultima: "",                 // última revisión de Compra Ágil (para pedir solo lo nuevo)
  mp_ultima_sincronizacion: "",
  mp_ultimos_avisos: "",            // lo que quedó a medias en la última revisión (ej. Compra Ágil limitada)
  ultimo_resumen_licitaciones: "",
  // Datos de la empresa para el PDF de la cotización
  empresa_nombre: "Inversiones Kenott SpA",
  empresa_rut: "78.060.315-1",
  empresa_giro: "Venta al por mayor de materiales de construcción, artículos de ferretería, gasfitería y calefacción",
  empresa_actividad: "466302", // código de actividad económica (SII)
  empresa_contacto: "Marcela Espinosa",
  empresa_fono: "+56 9 4709 6606",
  empresa_email: "kenottinversiones@gmail.com",
  responsable_nombre: "Nicol Orellana",
  responsable_cargo: "Jefa Departamento de Ventas",
  representante_nombre: "Marcela Tapia Espinosa",
  banco: "BCI",
  tipo_cuenta: "Cuenta Corriente en Pesos",
  numero_cuenta: "97527637",
  // --- Tactics Inversiones SpA (segunda empresa: se elige en cada cotización) ---
  tactics_nombre: "Tactics Inversiones SpA",
  tactics_rut: "76.999.682-6",
  tactics_giro: "Otras actividades de venta al por menor en comercios no especializados n.c.p.",
  tactics_actividad: "471990", // código de actividad económica (SII)
  tactics_direccion: "30 Sur #1008, La Campiña, Maule",
  tactics_contacto: "Jorge Orellana",
  tactics_email: "tacticsinversionesspa@gmail.com",
  tactics_fono: "+56 9 5667 9308",
  tactics_representante: "Jorge Orellana",
  tactics_banco: "BCI",
  tactics_tipo_cuenta: "Cuenta corriente en pesos",
  tactics_numero_cuenta: "13731173",
  tactics_entrega: "02 días hábiles",
  tactics_garantia: "6 meses",
  tactics_modalidad: "contratación de suministro de materiales",
  tactics_ultimo_numero_cotizacion: "592",
  texto_agradecimiento: "Agradecemos sinceramente la oportunidad de presentar esta cotización y quedamos a su disposición para atender cualquier consulta técnica o comercial relacionada con los productos y servicios ofertados.",
};

const getParametros = async (t) => {
  const filas = await Parametro.findAll({ transaction: t });
  const p = { ...DEFAULTS };
  filas.forEach((f) => { p[f.clave] = f.valor; });
  return p;
};

const setParametros = async (cambios, t) => {
  for (const [clave, valor] of Object.entries(cambios)) {
    if (!(clave in DEFAULTS)) continue;
    await Parametro.upsert({ clave, valor: String(valor) }, { transaction: t });
  }
  return getParametros(t);
};

// Precio de venta según tipo de cliente: compra x (1 + margen%)
const precioVenta = (compra, tipo, params) => {
  const c = Number(compra) || 0;
  if (!c) return 0;
  const pct = Number(tipo === "particular" ? params.margen_particular : params.margen_convenio) || 0;
  return Math.round(c * (1 + pct / 100));
};

module.exports = { DEFAULTS, getParametros, setParametros, precioVenta };
