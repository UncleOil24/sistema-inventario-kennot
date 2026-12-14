import { useState, useMemo, useEffect } from "react";
import { Totales, Estado, confirmar, modoPedido, elegir, Modal } from "./ui";
import ImportarLista from "./ImportarLista";
import ControlPresupuesto from "./Presupuesto";
import { conConfirmacion } from "./Recorrido";
import { api, contenidoDe, fmt, useProductos, precioSegun, sinTildes, descargar, lineaDesdeProducto, haceMeses, idCot, nombreCot, authFetch, API_URL } from "./lib";
import VistaPrevia from "./VistaPrevia";

// Identificador de la línea: su clave (el mismo producto puede ir en varias líneas, ej. tinetas de distintos colores);
// las líneas antiguas sin clave se identifican por el producto
const idL = (i) => (i.clave ? `c${i.clave}` : `p${i.producto_id}`);
const nuevaClave = () => `l${Date.now()}${Math.floor(Math.random() * 1000)}`;
const CASOS = { mismo: ["Mismo producto", ""], similar: ["Similar", "fila-similar"], nuevo: ["No está en catálogo", "fila-nuevo"] };
const PLAZO_DEFECTO = "02 días hábiles una vez aceptada la propuesta y emitida la orden de compra";

// Cotizador: arma la cotización con nuestros precios según el tipo de cliente.
// borrador: { id?, numero?, cliente_id, tipo_precio, nombre_cotizacion, validez_dias, notas, items }
// --- Envases: un producto que se vende en caja/bolsa de N unidades -----------------------------------
const contenidoLinea = (i) => (i.producto_id && (i.caso || "mismo") !== "nuevo" ? contenidoDe(i) : null);
const miles = (n) => Number(n).toLocaleString("es-CL");
const ENVASES = { CAJA: "caja", BOLSA: "bolsa", PACK: "pack", PAQUETE: "paquete", ROLLO: "rollo", JUEGO: "juego", PAR: "par", DISPLAY: "display" };
const nombreEnvase = (unidad, n, nombre = "") => {
  const u = String(unidad || "").toUpperCase();
  const delNombre = (String(nombre).toUpperCase().match(/\b(CAJA|BOLSA|PACK|PAQUETE|ROLLO|DISPLAY)\b/) || [])[1];
  const base = ENVASES[u] || ENVASES[delNombre] || "envase";
  return n === 1 ? base : base === "par" ? "pares" : base === "pack" ? "packs" : `${base}s`;
};
// La cantidad parece en unidades sueltas: igual o mayor que el contenido del envase
const debeConvertir = (i) => { const c = contenidoLinea(i); return !!c && Number(i.cantidad) >= c && !i.envase?.sin_conversion && !i.envase?.convertido; };
function convertirLinea(i) {
  const c = contenidoLinea(i); const pedido = Number(i.cantidad); const n = Math.ceil(pedido / c);
  const base = String(i.descripcion_cliente || i.nombre || "").replace(/\s*\(\d+ \w+ de [\d.]+ un = [\d.]+ un\)$/, "");
  return { ...i, cantidad: n, descripcion_cliente: `${base} (${n} ${nombreEnvase(i.unidad, n, i.nombre)} de ${miles(c)} un = ${miles(n * c)} un)`, envase: { convertido: pedido } };
}
function deshacerConversion(i) {
  const base = String(i.descripcion_cliente || "").replace(/\s*\(\d+ \w+ de [\d.]+ un = [\d.]+ un\)$/, "");
  return { ...i, cantidad: i.envase.convertido, descripcion_cliente: base === i.nombre ? "" : base, envase: { sin_conversion: true } };
}

// Costo por unidad de una línea: el suyo más el de sus componentes (ej. puerta + 3 bisagras)
const costoUnit = (i) => Number(i.costo || 0) + (i.componentes || []).reduce((s, c) => s + Number(c.costo || 0) * Number(c.por_unidad || 0), 0);

// Texto de las bases que viene pegado a la descripción del material ("…; COTIZAR ADJUNTANDO ANEXO TÉCNICO…",
// "…; LAS OFERTAS QUE CUMPLAN… SERÁN EVALUADAS"). Se detectan los trozos después de ";" que se repiten en varias
// líneas o que son instrucciones (cotizar, adjuntar, ofertas, evaluadas, anexo, adjudicación…). Nunca el primer trozo.
const INSTRUCCION = /\b(COTIZA|ADJUNT|OFERTA|OFERENTE|EVALUA|ANEXO|ADJUDICA|PROVEEDOR|DESPACH|FICHA T[ÉE]CNICA|SER[ÁA]N?\b|DEBER[ÁA]N?|SE SOLICITA|SOLICITAD|BASES|CONSULTA|FACTURA|GARANT[ÍI]A|PLAZO DE ENTREGA|CUMPLA)/i;
const normFrase = (t) => String(t || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Z0-9]+/g, " ").trim();
const partesDesc = (d) => String(d || "").split(/\s*;\s*/);
function frasesSobrantes(items) {
  const m = new Map();
  items.forEach((i) => {
    const vistas = new Set();
    partesDesc(i.descripcion_cliente).slice(1).forEach((p) => {
      const k = normFrase(p);
      if (k.length < 5 || vistas.has(k)) return;
      vistas.add(k);
      const e = m.get(k) || { clave: k, texto: p.trim(), n: 0, instruccion: INSTRUCCION.test(p) };
      e.n += 1; m.set(k, e);
    });
  });
  return [...m.values()].filter((e) => e.instruccion || e.n >= 2).sort((a, b) => b.instruccion - a.instruccion || b.n - a.n);
}
const sinFrases = (d, claves) => {
  const partes = partesDesc(d);
  return [partes[0], ...partes.slice(1).filter((p) => !claves.has(normFrase(p)))].filter((p) => p !== "").join("; ").replace(/[;\s]+$/, "");
};

function LimpiarDescripciones({ items, frases, onAplicar, onClose }) {
  const [marcadas, setMarcadas] = useState(() => new Set(frases.filter((f) => f.instruccion).map((f) => f.clave)));
  const cambian = items.filter((i) => sinFrases(i.descripcion_cliente, marcadas) !== String(i.descripcion_cliente || "").replace(/[;\s]+$/, ""));
  return (
    <Modal titulo="// Limpiar descripciones" onClose={onClose} ancho={760}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={!marcadas.size} onClick={() => onAplicar(marcadas)}>Quitar de {cambian.length} línea(s)</button></>}>
      <div className="mini" style={{ marginBottom: 8 }}>Textos de las bases pegados a la descripción del material. Marca los que quieres quitar (el nombre del material, lo que va antes del primer ";", nunca se toca).</div>
      {frases.map((f) => <label key={f.clave} className="compra-decidir" style={{ cursor: "pointer" }}>
        <span><input type="checkbox" checked={marcadas.has(f.clave)} onChange={(e) => { const n = new Set(marcadas); if (e.target.checked) n.add(f.clave); else n.delete(f.clave); setMarcadas(n); }} /> «{f.texto.length > 120 ? `${f.texto.slice(0, 120)}…` : f.texto}»</span>
        <span className="mini">en {f.n} línea(s){f.instruccion ? "" : " · se repite"}</span>
      </label>)}
      {cambian.length > 0 && <div className="mini" style={{ marginTop: 10 }}><strong>Así quedan (ejemplos):</strong>
        {cambian.slice(0, 3).map((i, k) => <div key={k} style={{ marginTop: 4 }}>• {sinFrases(i.descripcion_cliente, marcadas)}</div>)}</div>}
    </Modal>
  );
}

export default function Cotizador({ borrador, setBorrador, clientes, esAdmin, notify, onGuardada, irAClientes }) {
  const productos = useProductos();
  const [q, setQ] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [importar, setImportar] = useState(false);
  const [asociando, setAsociando] = useState(null); // línea "no está en catálogo" a la que se le busca producto
  const [componenteDe, setComponenteDe] = useState(null); // línea a la que se le agrega un componente (ej. bisagras de la puerta)
  const { items } = borrador;
  const cliente = clientes.find((c) => String(c.id) === String(borrador.cliente_id));
  const tipo = borrador.tipo_precio || cliente?.tipo || "convenio";

  const set = (cambios) => setBorrador((b) => ({ ...b, ...cambios }));
  const setItems = (fn) => setBorrador((b) => ({ ...b, items: typeof fn === "function" ? fn(b.items) : fn }));

  // Cambiar el tipo de precio recalcula las líneas que no se corrigieron a mano
  const cambiarTipo = (nuevo) => {
    setBorrador((b) => ({
      ...b, tipo_precio: nuevo,
      items: b.items.map((i) => (i.auto ? { ...i, precio: nuevo === "particular" ? i.particular : i.convenio } : i)),
    }));
  };
  const esGeneral = cliente?.codigo === "P-001";
  const elegirCliente = (id) => {
    const c = clientes.find((x) => String(x.id) === String(id));
    const nuevoTipo = c?.tipo || "convenio";
    setBorrador((b) => {
      // El ID impreso sigue al cliente, salvo que se haya escrito otro (p.ej. el de la solicitud de Mercado Público)
      const anterior = clientes.find((x) => String(x.id) === String(b.cliente_id));
      const idAuto = !b.id_solicitud || b.id_solicitud === anterior?.codigo;
      return {
      ...b, cliente_id: id, tipo_precio: nuevoTipo,
      // Nunca el ID de un proceso guardado como código del cliente (ej. "434-818-COT26"): sería de otra cotización
      id_solicitud: idAuto ? (c && c.codigo !== "P-001" && !/^\d+-\d+-[A-Z0-9]+$/i.test(c.codigo || "") ? c.codigo || "" : "") : b.id_solicitud,
      items: b.items.map((i) => (i.auto ? { ...i, precio: nuevoTipo === "particular" ? i.particular : i.convenio } : i)),
      };
    });
  };

  const sugerencias = useMemo(() => {
    const palabras = sinTildes(q).trim().split(/\s+/).filter(Boolean);
    if (!palabras.length) return [];
    return productos
      .filter((p) => { const t = sinTildes(`${p.codigo ?? ""} ${p.nombre}`); return palabras.every((w) => t.includes(w)); })
      .slice(0, 12);
  }, [q, productos]);

  const agregar = (p) => {
    if (componenteDe) {
      // Componente: no se imprime ni cambia el precio; su costo suma a la línea y en la venta se compra aparte
      setItems((l) => l.map((i) => (idL(i) === componenteDe ? { ...i, componentes: [...(i.componentes || []), { producto_id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, por_unidad: 1, costo: Number(p.precio_compra) || 0, proveedor: p.proveedor || null }] } : i)));
      setComponenteDe(null);
      setQ("");
      return;
    }
    if (asociando) {
      // La línea roja pasa a cotizarse con este producto (similar): se mantiene lo que pidió el cliente
      setItems((l) => l.map((i) => (idL(i) === asociando ? {
        ...lineaDesdeProducto(p, tipo), clave: i.clave || nuevaClave(), cantidad: i.cantidad, grupo: i.grupo, descripcion_cliente: i.descripcion_cliente, caso: "similar",
        nota_interna: `Cotizado con similar: ${p.nombre}`,
      } : i)));
      setAsociando(null);
      setQ("");
      return;
    }
    const repetido = items.some((i) => i.producto_id === p.id);
    setItems((l) => [...l, { ...lineaDesdeProducto(p, tipo), clave: nuevaClave(), caso: "mismo" }]);
    setQ("");
    if (repetido) notify("Ya estaba en la cotización: se agregó otra línea (ej. otro color). Escribe en cada una lo que pidió el cliente");
  };
  // Línea que no está en catálogo (rojo): la descripción del cliente y el precio a mano
  const agregarNoEsta = () => {
    const desc = q.trim();
    if (!desc) { notify("Escribe arriba lo que pidió el cliente", "danger"); return; }
    setItems((l) => [...l, { producto_id: null, clave: `n${Date.now()}`, nombre: desc, descripcion_cliente: desc, unidad: "UNIDAD", cantidad: 1, precio: "", costo: 0, caso: "nuevo", auto: false }]);
    setQ("");
  };
  const setLinea = (id, campo, val) => setItems((l) => l.map((i) => (idL(i) === id ? { ...i, [campo]: val, ...(campo === "precio" ? { auto: false } : {}) } : i)));
  const restaurarPrecio = (id) => setItems((l) => l.map((i) => (idL(i) === id ? { ...i, precio: tipo === "particular" ? i.particular : i.convenio, auto: true } : i)));

  const subtotal = items.reduce((s, i) => s + Number(i.precio || 0) * Number(i.cantidad || 0), 0);
  const costo = items.reduce((s, i) => s + costoUnit(i) * Number(i.cantidad || 0), 0);
  // Margen solo de las líneas con costo (las que no están en catálogo aún no tienen compra)
  const ventaConCosto = items.filter((i) => Number(i.costo) > 0).reduce((s, i) => s + Number(i.precio || 0) * Number(i.cantidad || 0), 0);
  const sinCosto = items.filter((i) => !(Number(i.costo) > 0)).length;
  const margen = ventaConCosto - costo;
  // Trae el costo vigente del catálogo a cada línea (tras corregir precios de compra). No toca el precio de venta.
  const traerCostos = async () => {
    const ids = [...new Set(items.flatMap((i) => [i.producto_id, ...(i.componentes || []).map((c) => c.producto_id)]).filter(Boolean))];
    if (!ids.length) return notify("No hay productos del catálogo en esta cotización", "warn");
    try {
      const prods = new Map((await Promise.all(ids.map((id) => api(`/productos/${id}`).catch(() => null)))).filter(Boolean).map((p) => [p.id, p]));
      let cambiadas = 0;
      const nuevo = (pid, actual) => { const p = prods.get(pid); const c = Number(p?.precio_compra) || 0; if (c > 0 && Math.round(c) !== Math.round(Number(actual) || 0)) { cambiadas++; return c; } return actual; };
      const antes = costo;
      const lista = items.map((i) => ({ ...i, ...(i.producto_id ? { costo: nuevo(i.producto_id, i.costo), proveedor: prods.get(i.producto_id)?.proveedor || i.proveedor } : {}),
        ...(i.componentes ? { componentes: i.componentes.map((c) => ({ ...c, costo: nuevo(c.producto_id, c.costo) })) } : {}) }));
      setItems(lista);
      const despues = lista.reduce((s, i) => s + costoUnit(i) * Number(i.cantidad || 0), 0);
      notify(cambiadas ? `✓ ${cambiadas} costo(s) actualizados: costo total ${fmt(antes)} → ${fmt(despues)}. Guarda para que quede.` : "Los costos ya están al día con el catálogo");
    } catch (e) { notify(e.message, "danger"); }
  };
  const sinPrecio = items.filter((i) => !(Number(i.precio) > 0)).length;
  const antiguos = items.filter((i) => i.precio_antiguo).length;

  const [externa, setExterna] = useState(false);
  const limpiar = () => setBorrador((b) => ({ empresa: b.empresa || "kenott", cliente_id: "", tipo_precio: "convenio", nombre_cotizacion: "", validez_dias: 30, notas: "", id_solicitud: "", plazo_entrega: "", cliente_nombre_doc: "", presupuesto: null, lugar_entrega: "", items: [] }));
  const empresa = borrador.empresa || "kenott";
  // El nombre no repite el ID del proceso (ya va en su recuadro): "Compra Ágil 2440-2281-COT26 – Materiales..." -> "Materiales..."
  useEffect(() => {
    const id = String(borrador.id_solicitud || "").trim();
    if (!id || !borrador.nombre_cotizacion) return;
    const esc = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const limpio = borrador.nombre_cotizacion.replace(new RegExp(`^\\s*(compra\\s+[áa]gil|licitaci[óo]n)?\\s*${esc}\\s*[–—-]?\\s*`, "i"), "").trim();
    if (limpio && limpio !== borrador.nombre_cotizacion) set({ nombre_cotizacion: limpio });
  }, [borrador.id_solicitud, borrador.nombre_cotizacion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Líneas que vienen de la lista del cliente (leída por Claude y revisada)
  const agregarLista = (nuevas, res) => {
    let convertidas = 0;
    setBorrador((b) => {
      const lista = [...b.items];
      for (const n0 of nuevas) {
        // Si pidieron unidades sueltas de un producto que se vende en envase (ej. 2.000 grapas, caja de 1.000), se convierte
        const n = debeConvertir(n0) ? convertirLinea(n0) : n0;
        if (n !== n0) convertidas++;
        // Solo se juntan si es el mismo producto Y lo mismo que pidió el cliente (distintos colores quedan en líneas separadas)
        const previa = n.producto_id && lista.find((i) => i.producto_id === n.producto_id && (i.descripcion_cliente || "") === (n.descripcion_cliente || ""));
        if (previa) Object.assign(previa, { cantidad: Number(previa.cantidad) + Number(n.cantidad) });
        else lista.push({ ...n, clave: n.clave || nuevaClave() });
      }
      return { ...b, items: lista, archivo_cliente: res.archivo, nombre_cotizacion: b.nombre_cotizacion || (res.cliente ? `Lista ${res.cliente}` : "") };
    });
    setImportar(false);
    notify(`✓ ${nuevas.length} líneas agregadas desde la lista del cliente${convertidas ? ` · ${convertidas} convertida(s) a envases: revísalas (marcadas en azul)` : ""}`);
  };

  // Cotización hecha fuera del sistema: líneas con su precio tal cual; se completan los datos vacíos que traiga el documento
  const agregarExterna = (nuevas, res) => {
    const e = res.encabezado || {};
    const rut = (x) => String(x || "").replace(/[^0-9kK]/g, "").toUpperCase();
    const cli = e.rut_cliente ? (clientes || []).find((c) => c.rut && rut(c.rut) === rut(e.rut_cliente)) : null;
    setBorrador((b) => ({
      ...b,
      items: [...b.items, ...nuevas.map((n) => ({ ...n, clave: nuevaClave() }))],
      externa: true,
      archivo_cliente: res.archivo,
      empresa: b.items.length ? b.empresa : e.empresa || b.empresa,
      cliente_id: b.cliente_id || (cli ? String(cli.id) : ""),
      id_solicitud: b.id_solicitud || e.id_solicitud || "",
      nombre_cotizacion: b.nombre_cotizacion || e.proyecto || "",
      plazo_entrega: b.plazo_entrega || e.plazo_entrega || "",
      lugar_entrega: b.lugar_entrega || e.lugar_entrega || "",
      notas: [b.notas, `Cotización externa${e.numero ? ` N° ${e.numero}` : ""}${e.fecha ? ` del ${e.fecha.split("-").reverse().join("-")}` : ""} (${res.archivo})${e.cliente && !cli ? ` · cliente en el documento: ${e.cliente}` : ""}`].filter(Boolean).join("\n"),
    }));
    setExterna(false);
    notify(`✓ ${nuevas.length} líneas de la cotización externa, con sus precios. Completa cliente e ID si faltan y guárdala como enviada.`);
  };

  const [previa, setPrevia] = useState(false);
  const [verLimpiar, setVerLimpiar] = useState(false);
  const frases = useMemo(() => frasesSobrantes(items), [items]);
  // Lo que se manda al guardar (también para la vista previa del PDF)
  const cuerpo = (estado) => {
    return {
      cliente_id: borrador.cliente_id ? Number(borrador.cliente_id) : null,
      ...(esGeneral ? { cliente: String(borrador.cliente_nombre_doc || "").trim() } : {}),
      id_solicitud: String(borrador.id_solicitud || "").trim() || null,
      plazo_entrega: String(borrador.plazo_entrega || "").trim() || null,
      tipo_precio: tipo,
      empresa,
      nombre_cotizacion: borrador.nombre_cotizacion || undefined,
      validez_dias: Number(borrador.validez_dias) || 30,
      notas: borrador.notas || null,
      archivo_cliente: borrador.archivo_cliente || null,
      estado,
      presupuesto: borrador.presupuesto || null,
      lugar_entrega: borrador.lugar_entrega || null,
      items: items.map((i) => ({
        producto_id: i.producto_id || null, clave: i.clave || null, caso: i.caso || "mismo", cantidad: Number(i.cantidad),
        precio: i.precio === "" ? null : Number(i.precio), descripcion_cliente: i.descripcion_cliente || null, grupo: i.grupo || null,
        nota_interna: i.nota_interna || null, unidad: i.unidad, envase: i.envase || null,
        componentes: (i.componentes || []).filter((c) => Number(c.por_unidad) > 0).map((c) => ({ producto_id: c.producto_id, por_unidad: Number(c.por_unidad), costo: c.costo })),
      })),
    };
  };
  const guardar = async (estadoPedido, salida = null, papel = "carta") => {
    if (!items.length) return;
    let modo = null;
    if (salida === "pedido-proveedor") { modo = await modoPedido(items); if (!modo) return; }
    // Una cotización ya enviada que se corrige sigue enviada al "Guardar"
    const estado = estadoPedido === "borrador" && borrador.estado === "cotizacion" ? "cotizacion" : estadoPedido;
    if (sinPrecio && estado === "cotizacion" && !(await confirmar(`${sinPrecio} línea(s) sin precio.`, { titulo: "Finalizar cotización", boton: "Finalizar igual" }))) return;
    // ¿El ID es un proceso de Merc. Público? Si no está (o va sin ID), se sugieren procesos del mismo organismo
    let idElegido = null;
    const idAhora = String(borrador.id_solicitud || "").trim();
    if (estado === "cotizacion" && borrador.cliente_id && !esGeneral && (!idAhora || /^\d+-\d+-[A-Z0-9]+$/i.test(idAhora))) {
      try {
        const r = await api(`/cotizaciones/revisar-id?id=${encodeURIComponent(idAhora)}&cliente_id=${borrador.cliente_id}&nombre=${encodeURIComponent(borrador.nombre_cotizacion || "")}`);
        if (r.cerrado && !(await confirmar(`El proceso ${idAhora} ya cerró el ${String(r.cerrado).slice(0, 10).split("-").reverse().join("-")} en Mercado Público: no se puede postular.\n\n¿Finalizar la cotización igual (por ejemplo, para enviarla por correo)?`, { titulo: "Proceso cerrado", boton: "Finalizar igual" }))) return;
        if (!r.existe && r.sugerencias?.length) {
          const fc = (f) => (f ? ` · cierra ${String(f).slice(0, 10).split("-").reverse().join("-")}` : "");
          const v = await elegir(idAhora ? `El ID ${idAhora} no está en Merc. Público. ¿Es alguno de estos procesos del mismo organismo?` : "La cotización va sin ID. ¿Es alguno de estos procesos del mismo organismo?",
            [...r.sugerencias.map((x) => ({ valor: x.codigo, texto: `Usar ${x.codigo} · ${String(x.nombre || "").slice(0, 70)}${fc(x.fecha_cierre)}` })), { valor: "__mantener", texto: idAhora ? `Dejar ${idAhora}` : "Seguir sin ID" }],
            { titulo: "ID del proceso" });
          if (!v) return;
          if (v !== "__mantener") { idElegido = v; set({ id_solicitud: v }); }
        }
      } catch { /* sin revisión: sigue igual */ }
    }
    if (estado === "cotizacion" && !idElegido && !String(borrador.id_solicitud || "").trim() && !(await confirmar("La cotización va sin ID (del cliente o de la solicitud).", { titulo: "Finalizar cotización", boton: "Finalizar igual" }))) return;
    if (esGeneral && !String(borrador.cliente_nombre_doc || "").trim()) { notify("Cliente general: escribe el nombre que va en esta cotización", "danger"); return; }
    setGuardando(true);
    try {
      const body = { ...cuerpo(estado), ...(idElegido ? { id_solicitud: idElegido } : {}) };
      // Si la otra empresa ya cotizó este proceso, el servidor avisa (art. 60) y se pide confirmación
      const cot = borrador.id
        ? await conConfirmacion(`/cotizaciones/${borrador.id}`, body, "PUT")
        : await conConfirmacion("/cotizaciones", body);
      if (salida === "pedido-proveedor") await descargar(`/cotizaciones/${cot.id}/pedido-proveedor?modo=${modo}`, `Pedido_cotizacion_${idCot(cot)}.xlsx`);
      else if (salida) await descargar(`/cotizaciones/${cot.id}/${salida}?papel=${papel}`, `${idCot(cot)}${cot.anterior ? "_anterior" : ""}-${cot.cliente || "cliente"}.${salida === "excel" ? "xlsx" : "pdf"}`);
      const que = { borrador: "guardada (En ejecución)", espera_proveedor: "guardada en Esperando proveedor · Excel del pedido descargado", cotizacion: "finalizada (Enviadas)" }[estado];
      notify(`✓ ${nombreCot(cot)} ${que}${salida && salida !== "pedido-proveedor" ? ` · ${salida === "excel" ? "Excel" : "PDF"} descargado` : ""}`);
      limpiar();
      onGuardada?.(cot);
    } catch (e) { if (!e.cancelado) notify(e.message, "danger"); }
    finally { setGuardando(false); }
  };
  const grupos = (borrador.presupuesto?.grupos || []).filter((g) => g.nombre);
  const sinCostoTodas = items.filter((i) => !(Number(i.costo) > 0)).length;

  return (
    <>
      {(borrador.id || items.length > 0) && (
        <div className="franja-edicion">
          <span>✎ {borrador.id ? `Editando ${nombreCot({ ...borrador, empresa: borrador.empresa_original || empresa })}` : "Cotización nueva en preparación (el número se asigna al guardar)"}</span>
          {((esGeneral ? borrador.cliente_nombre_doc : cliente?.nombre) || borrador.cliente_nombre_doc) && <span>· {(esGeneral ? borrador.cliente_nombre_doc : cliente?.nombre) || borrador.cliente_nombre_doc}</span>}
          {borrador.id_solicitud && <span>· ID {borrador.id_solicitud}</span>}
          {borrador.creado_por && <span>· por {borrador.creado_por}</span>}
          <span>· {items.length} línea(s)</span>
          <button className="link" onClick={async () => { if (await confirmar(borrador.id ? "Se pierden los cambios no guardados. La cotización guardada no se pierde." : "Se pierden las líneas de esta cotización nueva.", { titulo: borrador.id ? "Salir sin guardar" : "Descartar cotización", boton: borrador.id ? "Salir sin guardar" : "Descartar", peligro: true })) limpiar(); }}>{borrador.id ? "Salir sin guardar" : "Descartar"}</button>
        </div>
      )}
      {frases.length > 0 && <div className="aviso" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>🧹 {items.filter((i) => partesDesc(i.descripcion_cliente).slice(1).some((p) => frases.some((f) => f.clave === normFrase(p)))).length} línea(s) traen texto que no es del material (ej. «{frases[0].texto.slice(0, 60)}{frases[0].texto.length > 60 ? "…" : ""}»).
        <button className="btn btn-primary btn-sm" onClick={() => setVerLimpiar(true)}>Revisar y quitar</button></div>}
      {verLimpiar && <LimpiarDescripciones items={items} frases={frases} onClose={() => setVerLimpiar(false)}
        onAplicar={(claves) => { setItems((l) => l.map((i) => (i.descripcion_cliente ? { ...i, descripcion_cliente: sinFrases(i.descripcion_cliente, claves) } : i))); setVerLimpiar(false); notify("✓ Descripciones limpias (guarda la cotización para que quede)"); }} />}
      <div className={`panel ${borrador.id || items.length ? "panel-cotizando" : ""}`}>
        <div className="field">
          <label>Cotiza la empresa</label>
          <div className="chips">
            {[["kenott", "Inversiones Kenott"], ["tactics", "Tactics Inversiones"]].map(([v, t]) => (
              <button key={v} className={`chip ${empresa === v ? "activo" : ""}`} disabled={borrador.anterior && v !== borrador.empresa_original} onClick={() => set({ empresa: v })}>{empresa === v ? "● " : ""}{t}</button>
            ))}
            <span className="mini" style={{ alignSelf: "center" }}>El PDF y el Excel salen con los datos, el formato y la numeración de esa empresa.{borrador.id && borrador.empresa_original && borrador.empresa_original !== empresa ? " Al guardar recibe un número nuevo de esa empresa." : ""}</span>
          </div>
        </div>
        <div className="fields-row tres">
          <div className="field">
            <label>Cliente</label>
            <div style={{ display: "flex", gap: 6 }}>
              <select value={borrador.cliente_id || ""} onChange={(e) => elegirCliente(e.target.value)}>
                <option value="">— Seleccionar cliente —</option>
                {clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo ? `${c.codigo} · ` : ""}{c.nombre}</option>)}
              </select>
              <button className="btn btn-ghost btn-sm" title="Nuevo cliente" onClick={irAClientes}>+</button>
            </div>
          </div>
          <div className="field">
            <label>Tipo de precio</label>
            <select value={tipo} onChange={(e) => cambiarTipo(e.target.value)}>
              <option value="convenio">Convenio (instituciones)</option>
              <option value="particular">Particular</option>
            </select>
          </div>
          <div className="field">
            <label>Validez (días)</label>
            <input type="number" min="1" value={borrador.validez_dias} onChange={(e) => set({ validez_dias: e.target.value })} />
          </div>
        </div>
        {esGeneral && (
          <div className="field">
            <label>Nombre del cliente en esta cotización</label>
            <input value={borrador.cliente_nombre_doc || ""} onChange={(e) => set({ cliente_nombre_doc: e.target.value })} placeholder="Ej: Juan Pérez (solo para este documento, no se crea un cliente)" />
          </div>
        )}
        <div className="fields-row">
          <div className="field">
            <label>ID del cliente o de la solicitud</label>
            <input value={borrador.id_solicitud || ""} onChange={(e) => set({ id_solicitud: e.target.value })} placeholder={cliente?.codigo && !esGeneral ? cliente.codigo : "Ej: 1422-20-COT26"} />
            <div className="mini">Se imprime en la cotización y queda en la venta y sus compras.</div>
          </div>
          <div className="field">
            <label>Plazo de entrega</label>
            <input value={borrador.plazo_entrega || ""} onChange={(e) => set({ plazo_entrega: e.target.value })} placeholder={PLAZO_DEFECTO} />
            <div className="mini">Vacío = el de Configuración. Va en las condiciones comerciales.</div>
          </div>
        </div>
        <div className="field">
          <label>Lugar de entrega (opcional, se imprime)</label>
          <input value={borrador.lugar_entrega || ""} onChange={(e) => set({ lugar_entrega: e.target.value })} placeholder="Ej: Bodega municipal, Linares" />
        </div>
        <div className="field">
          <label>{empresa === "tactics" ? "Proyecto" : "Descripción"} (se imprime)</label>
          <input value={borrador.nombre_cotizacion} onChange={(e) => set({ nombre_cotizacion: e.target.value })} placeholder="Ej: Materiales mantención Liceo Laura Urrutia" />
        </div>
        {cliente?.estado_credito === "suspendido" && <div className="aviso">⚠ {cliente.nombre} tiene el crédito suspendido (deuda vencida). Se puede cotizar, pero al registrar la venta el sistema pedirá confirmación.</div>}
        {!cliente && <div className="mini">Sin cliente se usa precio convenio. Si es institución, usa convenio; en duda, convenio.</div>}
      </div>

      {/* El documento del cliente se sube solo al comenzar: después no se reemplaza lo ya armado */}
      {items.length === 0 ? (
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <button className="btn btn-ghost" onClick={() => setImportar(true)}>⇪ Subir lista del cliente (Excel, PDF, Word o foto)</button>
          <button className="btn btn-ghost" title="Cotización nuestra hecha fuera del sistema: se pasa al formato del sistema con sus precios tal cual" onClick={() => setExterna(true)}>⇪ Incluir cotización externa</button>
        </div>
      ) : borrador.archivo_cliente && <div className="mini" style={{ marginBottom: 8 }}>Lista del cliente: {borrador.archivo_cliente}</div>}
      <div className="field" style={{ position: "relative", marginBottom: "1rem" }}>
        <label>Agregar producto</label>
        {componenteDe && <div className="aviso">Agregando un <strong>componente</strong> a "{(() => { const x = items.find((i) => idL(i) === componenteDe); return x?.descripcion_cliente || x?.nombre; })()}" (se compra aparte, no se imprime): busca el producto y elígelo. <button className="link" onClick={() => setComponenteDe(null)}>Cancelar</button></div>}
        {asociando && <div className="aviso">Buscando el producto nuestro para "{items.find((i) => idL(i) === asociando)?.descripcion_cliente}": elige uno de la lista. <button className="link" onClick={() => setAsociando(null)}>Cancelar</button></div>}
        <div style={{ display: "flex", gap: 6 }}>
          <input className="search-input" style={{ paddingLeft: 12 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder='Palabras en cualquier orden o N°. Ej: "cemento 25", "1416"' />
          {!asociando && !componenteDe && q.trim() && <button className="btn btn-ghost btn-sm" title="Agrega lo escrito como línea que no está en el catálogo (en rojo), con precio a mano" onClick={agregarNoEsta}>+ No está en catálogo</button>}
        </div>
        {sugerencias.length > 0 && (
          <div className="sugerencias">
            {sugerencias.map((p) => {
              const precio = precioSegun(p, tipo);
              return (
                <button key={p.id} className="sugerencia" onClick={() => agregar(p)}>
                  <span><span className="mini">{p.codigo}</span> {p.nombre}</span>
                  <span className="sug-meta">{p.unidad} · {precio ? fmt(precio) : "sin precio"}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="cot-empty">// cotización vacía — busca productos arriba o agrégalos desde el Catálogo</div>
      ) : (
        <>
          {sinPrecio > 0 && <div className="aviso">{sinPrecio} línea(s) sin precio (en amarillo): ingresa el precio a mano o pide cotización al proveedor.</div>}
          {antiguos > 0 && <div className="aviso">⏱ {antiguos} línea(s) con precio de compra antiguo: conviene confirmar el precio con el proveedor antes de enviar.</div>}
          <div className="table-wrap" style={{ marginBottom: "1rem" }}>
            <table className="table table-compacta">
              <thead><tr>
                <th>N°</th><th>Producto</th>{grupos.length > 0 && <th>Grupo</th>}<th>Cant.</th><th>Precio venta</th><th>Total</th>
                {esAdmin && <th>Costo</th>}{esAdmin && <th>Margen</th>}<th></th>
              </tr></thead>
              <tbody>
                {items.map((i) => {
                  const k = idL(i);
                  const cu = costoUnit(i);
                  const m = (Number(i.precio) - cu) * Number(i.cantidad);
                  const mp = Number(i.precio) ? Math.round(((Number(i.precio) - cu) / Number(i.precio)) * 100) : 0;
                  const setComp = (n, cambios) => setItems((l) => l.map((x) => (idL(x) === k ? { ...x, componentes: (x.componentes || []).map((c, j) => (j === n ? { ...c, ...cambios } : c)) } : x)));
                  const quitarComp = (n) => setItems((l) => l.map((x) => (idL(x) === k ? { ...x, componentes: (x.componentes || []).filter((_, j) => j !== n) } : x)));
                  const caso = i.caso || "mismo";
                  const totalLinea = Number(i.precio || 0) * Number(i.cantidad || 0);
                  const resto = subtotal - totalLinea;
                  const presuTotal = Number(borrador.presupuesto?.total) || 0;
                  // Monto raro: una línea que vale más de 5 veces todo el resto junto, o más que el presupuesto (ej. unidad mal puesta)
                  const raro = totalLinea > 0 && ((items.length >= 3 && totalLinea > resto * 5) || (presuTotal > 0 && totalLinea * 1.19 > presuTotal));
                  const cont = contenidoLinea(i);
                  return (
                    <tr key={k} className={raro ? "fila-raro" : CASOS[caso]?.[1] || (!(Number(i.precio) > 0) ? "fila-alerta" : "")}>
                      <td className="id-cell">{i.codigo ?? ""}</td>
                      <td>
                        <input className="desc-cliente" value={i.descripcion_cliente || ""} placeholder={i.nombre} title="Se imprime en la cotización (lo que pidió el cliente)"
                          onChange={(e) => setLinea(k, "descripcion_cliente", e.target.value)} />
                        <div className="mini">
                          {caso === "nuevo"
                            ? <><strong style={{ color: "var(--danger)" }}>No está en catálogo</strong> · precio a mano · <button className="link" onClick={() => { setAsociando(k); setQ(i.descripcion_cliente || ""); }}>buscar producto similar</button></>
                            : <>
                              <select className="caso-select" value={caso} onChange={(e) => setLinea(k, "caso", e.target.value)}>
                                <option value="mismo">Mismo</option><option value="similar">Similar</option>
                              </select>
                              {" "}nuestro: {i.nombre} · {i.unidad}{esAdmin && i.proveedor ? ` · ${i.proveedor}` : ""}
                              {i.precio_antiguo && <span className="antiguo"> · ⏱ precio {haceMeses(i.fecha_precio)}</span>}
                            </>}
                        </div>
                        {debeConvertir(i) && (
                          <div className="aviso-envase">
                            ¿{miles(i.cantidad)} unidades = {Math.ceil(Number(i.cantidad) / cont)} {nombreEnvase(i.unidad, Math.ceil(Number(i.cantidad) / cont), i.nombre)} de {miles(cont)}? El precio es por {nombreEnvase(i.unidad, 1, i.nombre)} de {miles(cont)} un.
                            {" "}<button className="link" onClick={() => setItems((l) => l.map((x) => (idL(x) === k ? convertirLinea(x) : x)))}>Convertir</button>
                            {" · "}<button className="link" onClick={() => setItems((l) => l.map((x) => (idL(x) === k ? { ...x, envase: { sin_conversion: true } } : x)))}>La cantidad está bien</button>
                          </div>
                        )}
                        {i.envase?.convertido && <div className="mini" style={{ color: "var(--accent)" }}>Convertido desde {miles(i.envase.convertido)} un · <button className="link" onClick={() => setItems((l) => l.map((x) => (idL(x) === k ? deshacerConversion(x) : x)))}>deshacer</button></div>}
                        {raro && <div className="mini" style={{ color: "var(--danger)" }}>⚠ Esta línea vale {fmt(totalLinea)}{presuTotal > 0 && totalLinea * 1.19 > presuTotal ? ", más que todo el presupuesto" : ", más de 5 veces todo el resto de la cotización"}: revisa la cantidad y la unidad.</div>}
                        {(i.componentes || []).map((c, n) => (
                          <div key={n} className="componente-linea">
                            ↳ <strong>{c.nombre}</strong>
                            <input className="qty-input" style={{ width: 52 }} type="number" min="0" step="any" value={c.por_unidad} onChange={(e) => setComp(n, { por_unidad: e.target.value })} title="Cuántos por cada unidad de la línea" />
                            por {String(i.unidad || "unidad").toLowerCase()} = {Math.round(Number(c.por_unidad || 0) * Number(i.cantidad || 0) * 1000) / 1000} {c.unidad}
                            {esAdmin && <> · costo {fmt(c.costo)}</>}
                            <button className="link" onClick={() => quitarComp(n)} title="Quitar componente">✕</button>
                          </div>
                        ))}
                        {i.producto_id && <button className="link mini" title="Producto que va con esta línea y se compra aparte (no se imprime ni cambia el precio; su costo suma a la línea). Ej: bisagras de una puerta, rodillo de la pintura"
                          onClick={() => { setComponenteDe(k); setAsociando(null); setQ(""); window.scrollTo({ top: 0, behavior: "smooth" }); }}>+ componente</button>}
                        {caso !== "mismo" && <input className="desc-cliente nota" value={i.nota_interna || ""} placeholder="Nota interna (no se imprime)" onChange={(e) => setLinea(k, "nota_interna", e.target.value)} />}
                      </td>
                      {grupos.length > 0 && <td>
                        <select className="filter-select" style={{ minWidth: 110 }} value={i.grupo || ""} onChange={(e) => setLinea(k, "grupo", e.target.value)}>
                          <option value="">—</option>{grupos.map((g) => <option key={g.nombre}>{g.nombre}</option>)}
                        </select>
                      </td>}
                      <td><input className="qty-input" type="number" min="0" step="any" value={i.cantidad} onChange={(e) => setLinea(k, "cantidad", e.target.value)} /></td>
                      <td>
                        <input className="qty-input" style={{ width: 96 }} type="number" min="0" value={i.precio} placeholder="a mano" onChange={(e) => setLinea(k, "precio", e.target.value)} />
                        {!i.auto && i.producto_id && <button className="link" title="Volver al precio calculado" onClick={() => restaurarPrecio(k)}>↺</button>}
                      </td>
                      <td className="price-cell">{fmt(Number(i.precio || 0) * Number(i.cantidad))}</td>
                      {esAdmin && <td className="price-cell compra">{i.costo ? fmt(cu) : "—"}{i.componentes?.length > 0 && i.costo ? <div className="mini">con componentes</div> : null}</td>}
                      {esAdmin && <td className="mini" style={{ color: m < 0 ? "var(--danger)" : undefined }}>{i.costo ? `${fmt(m)} · ${mp}%` : "—"}</td>}
                      <td><button className="btn btn-danger btn-sm" onClick={() => setItems((l) => l.filter((x) => idL(x) !== k))}>✕</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ControlPresupuesto presupuesto={borrador.presupuesto} setPresupuesto={(p) => set({ presupuesto: p })} items={items} setItems={setItems} verCostos={esAdmin} />
          <div className="dash-grid" style={{ marginTop: 12 }}>
            <Totales subtotal={subtotal} />
            {esAdmin && (
              <div className="cot-totals" style={{ marginBottom: 0 }}>
                <div className="total-row"><span className="total-label">Costo (compra)</span><span className="total-value">{fmt(costo)}</span></div>
                <div className="total-row"><span className="total-label">Margen bruto</span><span className="total-value">{fmt(margen)}</span></div>
                <hr className="divider" />
                <div className="total-row grand"><span className="total-label">Margen %</span><span className="total-value">{ventaConCosto ? Math.round((margen / ventaConCosto) * 100) : 0}%</span></div>
                {sinCosto > 0 && <div className="mini">{sinCosto} línea(s) sin costo no cuentan en el margen.</div>}
                <button className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} title="Si corregiste precios de compra en el Catálogo, trae esos costos a esta cotización. El precio de venta no cambia." onClick={traerCostos}>🔄 Traer costos actuales del catálogo</button>
                <div className="mini">Interno: no se imprime en la cotización. <Estado valor={tipo} /></div>
              </div>
            )}
          </div>
        </>
      )}

      <div className="toolbar" style={{ marginTop: "1rem", justifyContent: "flex-end" }}>
        {guardando && <span className="mini"><span className="spinner"></span>Guardando...</span>}
        <button className="btn btn-ghost" title="Queda en Cotizaciones → En ejecución para seguir después" onClick={() => guardar("borrador")} disabled={!items.length || guardando}>Guardar</button>
        <button className="btn btn-ghost" title="Descarga el detalle de materiales sin valores (hoja General y una por especialidad) para enviar a cotizar. Queda en Esperando proveedor." onClick={() => guardar("espera_proveedor", "pedido-proveedor")} disabled={!items.length || guardando}>Pedir cotización a proveedor{sinCostoTodas ? ` (${sinCostoTodas})` : ""}</button>
        <button className="btn btn-primary" title="Ver cómo queda el PDF (papel Carta u Oficio) y desde ahí finalizar con PDF o Excel" onClick={() => setPrevia(true)} disabled={!items.length || guardando}>👁 Vista previa y finalizar</button>
        {borrador.externa && !borrador.id && <button className="btn btn-success" title="Ya se envió al cliente fuera del sistema: queda en Enviadas sin descargar nada" onClick={() => guardar("cotizacion")} disabled={!items.length || guardando}>✓ Guardar como enviada</button>}
      </div>
      {previa && <VistaPrevia titulo={borrador.nombre_cotizacion || "cotización"} onClose={() => setPrevia(false)}
        cargar={(papel) => authFetch(`${API_URL}/api/cotizaciones/vista-previa?papel=${papel}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...cuerpo("cotizacion"), id: borrador.id || null }) })}
        botones={(papel) => <>
          <button className="btn btn-ghost" onClick={() => setPrevia(false)}>Seguir editando</button>
          <button className="btn btn-ghost" title="Queda en Enviadas" disabled={guardando} onClick={() => { setPrevia(false); guardar("cotizacion", "excel", papel); }}>Finalizar + Excel</button>
          <button className="btn btn-primary" title="Queda en Enviadas" disabled={guardando} onClick={() => { setPrevia(false); guardar("cotizacion", "pdf", papel); }}>Finalizar + PDF</button>
        </>} />}
      {importar && <ImportarLista tipo={tipo} esAdmin={esAdmin} notify={notify} onClose={() => setImportar(false)} onAgregar={agregarLista} />}
      {externa && <ImportarLista externa tipo={tipo} esAdmin={esAdmin} notify={notify} onClose={() => setExterna(false)} onAgregar={agregarExterna} />}
    </>
  );
}
