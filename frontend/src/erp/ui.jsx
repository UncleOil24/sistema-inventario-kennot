// Piezas compartidas por las vistas del ERP
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { conflictoMedidas } from "./medidas";
import { fmt, fecha, hoyISO, sinTildes, descargarPost, api, imprimirHTML, escaparHTML, nombreArchivo, nombreCorto, buscarProveedores, claveProveedor, invalidarProductos } from "./lib";

// Ventanas minimizadas (barra abajo): la ventana sigue abierta y oculta, con todo lo que tenía
const dock = { items: [], subs: new Set() };
const avisarDock = () => dock.subs.forEach((f) => f([...dock.items]));
let seccionDock = null;
export const setSeccionDock = (s) => { seccionDock = s; };
export function useDock() {
  const [items, setItems] = useState(dock.items);
  useEffect(() => { dock.subs.add(setItems); setItems([...dock.items]); return () => { dock.subs.delete(setItems); }; }, []);
  return items;
}
const textoTitulo = (t) => (typeof t === "string" ? t : Array.isArray(t) ? t.filter((x) => typeof x === "string").join("") : "Ventana").replace(/^\/\/\s*/, "").trim() || "Ventana";

export function Modal({ titulo, onClose, children, footer, ancho = 480, minimizable }) {
  const [min, setMin] = useState(false);
  const id = useRef(Math.random());
  // Las ventanas de trabajo (anchas) se pueden minimizar; los avisos chicos no
  const puedeMin = minimizable ?? (typeof ancho === "string" || Number(ancho) >= 600);
  const tit = textoTitulo(titulo);
  useEffect(() => {
    if (!min) return undefined;
    dock.items = [...dock.items, { id: id.current, titulo: tit, seccion: seccionDock, restaurar: () => setMin(false) }];
    avisarDock();
    return () => { dock.items = dock.items.filter((x) => x.id !== id.current); avisarDock(); };
  }, [min]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    // Un clic fuera del recuadro NO cierra la ventana (se perdía lo escrito): se cierra con × o con Cancelar/Cerrar
    <div className="modal-overlay" style={min ? { display: "none" } : undefined}>
      <div className="modal" style={{ maxWidth: ancho }}>
        <div className="modal-header">
          <span className="modal-title">{titulo}</span>
          {puedeMin && <button className="modal-minimizar" title="Minimizar: revisa otra área y vuelve con la barra de abajo" aria-label="Minimizar" onClick={() => setMin(true)}>–</button>}
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

const ESTADOS = {
  borrador: ["Borrador", "neutral"],
  recibida: ["Recibida", "ok"],
  emitida: ["Emitida", "ok"],
  anulada: ["Anulada", "muted"],
  pendiente: ["Pendiente", "warn"],
  parcial: ["Pago parcial", "info"],
  pagada: ["Pagada", "ok"],
  vendida: ["Vendida", "ok"],
  cotizacion: ["Cotización", "info"],
  aceptada: ["Aceptada · venta", "ok"],
  rechazada: ["Rechazada", "muted"],
  vencida: ["Vencida", "warn"],
  convenio: ["Convenio", "info"],
  particular: ["Particular", "neutral"],
  web: ["Tienda web", "neutral"],
  proveedor: ["Proveedor", "info"],
  exacto: ["Exacto", "ok"],
  equivalente: ["Equivalente", "info"],
  parecido: ["Parecido", "warn"],
  sin_producto: ["Sin producto", "warn"],
  nuevo: ["Nuevo en catálogo", "info"],
  activo: ["Activo", "ok"],
  inactivo: ["Inactivo", "muted"],
  abierto: ["En curso", "info"],
  kenott: ["Kenott", "ok"],
  tactics: ["Tactics", "info"],
  cerrado: ["Terminado", "neutral"],
};
export function Estado({ valor }) {
  const [txt, tono] = ESTADOS[valor] || [valor, "neutral"];
  return <span className={`estado estado-${tono}`}>{txt}</span>;
}

// Editor de líneas: buscar producto, agregar, editar cantidad y precio.
// precioDe(producto) -> precio sugerido para la línea (venta según tipo de cliente, o compra)
export function ItemsEditor({ items, setItems, productos, precioDe, etiquetaPrecio = "Precio neto" }) {
  const [q, setQ] = useState("");
  const sugerencias = useMemo(() => {
    const palabras = sinTildes(q).trim().split(/\s+/).filter(Boolean);
    if (!palabras.length) return [];
    return productos
      .filter((p) => { const t = sinTildes(`${p.codigo ?? ""} ${p.nombre}`); return palabras.every((w) => t.includes(w)); })
      .filter((p) => !items.some((i) => i.producto_id === p.id))
      .slice(0, 10);
  }, [q, productos, items]);

  const agregar = (p) => {
    setItems([...items, { producto_id: p.id, nombre: p.nombre, unidad: p.unidad, cantidad: 1, precio: Number(precioDe(p)) || 0 }]);
    setQ("");
  };
  const set = (id, campo, val) => setItems(items.map((i) => (i.producto_id === id ? { ...i, [campo]: val } : i)));
  const subtotal = items.reduce((s, i) => s + Number(i.precio || 0) * Number(i.cantidad || 0), 0);

  return (
    <div className="items-editor">
      <div className="field" style={{ position: "relative" }}>
        <label>Agregar producto</label>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Palabras en cualquier orden o N°..." />
        {sugerencias.length > 0 && (
          <div className="sugerencias">
            {sugerencias.map((p) => (
              <button key={p.id} className="sugerencia" onClick={() => agregar(p)}>
                <span>{p.nombre}</span>
                <span className="sug-meta">{p.unidad} · {fmt(precioDe(p))}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {items.length > 0 && (
        <div className="table-wrap">
          <table className="table table-compacta">
            <thead><tr><th>Producto</th><th>Cant.</th><th>{etiquetaPrecio}</th><th>Total</th><th></th></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.producto_id} className={!(Number(i.precio) > 0) ? "fila-alerta" : ""}>
                  <td>{i.nombre}<div className="mini">{i.unidad}{!(Number(i.precio) > 0) ? " — sin precio" : ""}</div></td>
                  <td><input className="qty-input" type="number" min="0" step="any" value={i.cantidad} onChange={(e) => set(i.producto_id, "cantidad", e.target.value)} /></td>
                  <td><input className="qty-input" style={{ width: 90 }} type="number" min="0" value={i.precio} onChange={(e) => set(i.producto_id, "precio", e.target.value)} /></td>
                  <td className="price-cell">{fmt(Number(i.precio) * Number(i.cantidad))}</td>
                  <td><button className="btn btn-danger btn-sm" onClick={() => setItems(items.filter((x) => x.producto_id !== i.producto_id))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Totales subtotal={subtotal} />
    </div>
  );
}

export function Totales({ subtotal, iva, total }) {
  const s = Number(subtotal) || 0;
  const i = iva ?? Math.round(s * 0.19);
  const t = total ?? s + i;
  return (
    <div className="cot-totals" style={{ marginBottom: 0 }}>
      <div className="total-row"><span className="total-label">Neto</span><span className="total-value">{fmt(s)}</span></div>
      <div className="total-row"><span className="total-label">IVA (19%)</span><span className="total-value">{fmt(i)}</span></div>
      <hr className="divider" />
      <div className="total-row grand"><span className="total-label">Total</span><span className="total-value">{fmt(t)}</span></div>
    </div>
  );
}

// Lista de pagos/cobros + formulario para registrar uno nuevo
export function PagosPanel({ doc, tipo, onRegistrar, onEliminar, medioInicial }) {
  const saldo = Number(doc.total) - Number(doc.monto_pagado);
  const [form, setForm] = useState({ monto: Math.round(saldo), fecha: hoyISO(), medio: medioInicial || "transferencia", nota: "", factoring_entidad: "", factoring_comision: "" });
  const [enviando, setEnviando] = useState(false);
  const verbo = tipo === "cobro" ? "cobro" : "pago";

  const registrar = async () => {
    setEnviando(true);
    try { await onRegistrar({ ...form, monto: Number(form.monto), factoring_comision: Number(form.factoring_comision) || 0 }); }
    finally { setEnviando(false); }
  };

  return (
    <div className="panel">
      <div className="panel-titulo">
        {tipo === "cobro" ? "Cobros · falta cobrar" : "Pagos · falta pagar"} <strong style={{ color: saldo > 0 ? "var(--accent)" : "var(--success)" }}>{fmt(saldo)}</strong>
      </div>
      {(doc.pagos || []).length === 0 ? (
        <div className="mini">Sin {verbo}s registrados</div>
      ) : (
        <table className="table table-compacta">
          <tbody>
            {doc.pagos.map((p) => (
              <tr key={p.id}>
                <td className="mini">{fecha(p.fecha)}</td>
                <td className="mini">{p.medio}{p.factoring_entidad ? ` ${p.factoring_entidad}` : ""}{Number(p.factoring_comision) > 0 ? ` · comisión ${fmt(p.factoring_comision)}` : ""}{p.nota ? ` · ${p.nota}` : ""}</td>
                <td className="price-cell">{fmt(p.monto)}</td>
                <td className="mini">{p.creado_por || ""}</td>
                <td>{onEliminar && <button className="btn btn-danger btn-sm" title={`Eliminar ${verbo}`} onClick={() => onEliminar(p)}>✕</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {doc.estado !== "anulada" && saldo > 0.5 && (
        <div className="pago-form">
          <input type="number" value={form.monto} onChange={(e) => setForm({ ...form, monto: e.target.value })} title="Monto" />
          <input type="date" value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} />
          <select value={form.medio} onChange={(e) => setForm({ ...form, medio: e.target.value })}>
            {["transferencia", "efectivo", "cheque", "tarjeta", "vale vista", ...(tipo === "cobro" ? ["factoring"] : []), "otro"].map((m) => <option key={m}>{m}</option>)}
          </select>
          {form.medio === "factoring" && <>
            <input placeholder="Entidad de factoring" value={form.factoring_entidad} onChange={(e) => setForm({ ...form, factoring_entidad: e.target.value })} />
            <input type="number" placeholder="Comisión ($)" value={form.factoring_comision} onChange={(e) => setForm({ ...form, factoring_comision: e.target.value })} title="Queda como gasto financiero de la venta" />
          </>}
          <button className="btn btn-success btn-sm" disabled={enviando || !(Number(form.monto) > 0)} onClick={registrar}>
            + Registrar {verbo}
          </button>
        </div>
      )}
    </div>
  );
}

export function Cargando() {
  return <div className="cot-empty"><span className="spinner"></span>Cargando...</div>;
}

// Selector de producto para revisar un calce: candidatos propuestos + búsqueda en todo el catálogo
export function SelectorProducto({ valor, candidatos = [], productos, onChange, precioDe, permitirNinguno = true }) {
  const [buscando, setBuscando] = useState(false);
  const [q, setQ] = useState("");
  const sugerencias = useMemo(() => {
    const palabras = sinTildes(q).trim().split(/\s+/).filter(Boolean);
    if (!palabras.length) return [];
    return (productos || []).filter((p) => { const t = sinTildes(`${p.codigo ?? ""} ${p.nombre}`); return palabras.every((w) => t.includes(w)); }).slice(0, 10);
  }, [q, productos]);
  const opciones = [...candidatos];
  if (valor && !opciones.some((c) => c.id === valor.id)) opciones.unshift(valor);

  if (buscando) {
    const cerrar = () => { setBuscando(false); setQ(""); };
    return (
      <div style={{ position: "relative", minWidth: 260 }}>
        <div style={{ display: "flex", gap: 4 }}>
          <input autoFocus className="qty-input" style={{ flex: 1, textAlign: "left" }} value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="🔍 Escribe nombre o N° del producto…" onKeyDown={(e) => { if (e.key === "Escape") cerrar(); if (e.key === "Enter" && sugerencias[0]) { onChange(sugerencias[0]); cerrar(); } }} />
          <button type="button" className="btn btn-ghost btn-sm" title="Volver a la lista" onClick={cerrar}>✕</button>
        </div>
        <div className="sugerencias">
          {!q.trim() ? <div className="mini" style={{ padding: "6px 10px", color: "var(--text3)" }}>Escribe para buscar en todo el catálogo ({(productos || []).length} productos)</div>
            : !sugerencias.length ? <div className="mini" style={{ padding: "6px 10px", color: "var(--text3)" }}>{(productos || []).length ? "No hay productos con esas palabras" : "Cargando catálogo…"}</div>
            : sugerencias.map((p) => (
              <button type="button" key={p.id} className="sugerencia" onMouseDown={(e) => { e.preventDefault(); onChange(p); cerrar(); }}>
                <span><span className="mini">{p.codigo}</span> {p.nombre}</span>
                {precioDe && <span className="sug-meta">{fmt(precioDe(p))}</span>}
              </button>
            ))}
        </div>
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 260 }}>
      <select className="select-linea" title={valor ? `${valor.codigo ? `${valor.codigo} · ` : ""}${valor.nombre}` : ""} value={valor?.id || ""} onChange={(e) => {
        if (e.target.value === "__buscar") { setBuscando(true); return; }
        onChange(opciones.find((c) => String(c.id) === e.target.value) || null);
      }}>
        {permitirNinguno && <option value="">— Ninguno —</option>}
        {opciones.map((c) => <option key={c.id} value={c.id}>{c.codigo ? `${c.codigo} · ` : ""}{c.nombre}</option>)}
        <option value="__buscar">🔍 Buscar otro...</option>
      </select>
      {valor && <div className="mini" style={{ color: "var(--text2)", whiteSpace: "normal", lineHeight: 1.3 }}>{valor.codigo ? <b>{valor.codigo}</b> : null}{valor.codigo ? " · " : ""}{valor.nombre}
        {" "}<button type="button" className="link mini" title="Corregir la descripción de este producto en el catálogo, sin salir de aquí" onClick={async () => {
          const nombre = await pedirTexto(`Corregir la descripción del producto N° ${valor.codigo ?? valor.id}.\nSe corrige en el catálogo para todas las cotizaciones futuras.`, { titulo: "✏ Corregir producto", valor: valor.nombre, boton: "Guardar", obligatorio: true });
          if (!nombre || nombre.trim().toUpperCase() === valor.nombre) return;
          try {
            const p = await api(`/productos/${valor.id}/nombre`, { method: "PUT", body: { nombre } });
            invalidarProductos();
            onChange({ ...valor, nombre: p.nombre });
          } catch (e) { window.alert(e.message); }
        }}>✏ corregir</button></div>}
    </div>
  );
}

// Recorrido de una venta (una OC = una venta)
export const ETAPAS_VENTA = [
  ["registrada", "Registrada", "Comercial la ingresó; falta que Operativo la acepte"],
  ["aceptada", "En compra", "Operativo la aceptó y está comprando"],
  ["lista", "Productos listos", "Llegó todo: lista para facturar y despachar"],
  ["despachada", "Despachada", "Salió hacia el cliente"],
  ["entregada", "Entregada", "El cliente la recibió"],
];
const TONO_ETAPA = { registrada: "warn", aceptada: "info", lista: "ok", despachada: "info", entregada: "ok" };
const FACTURA = { sin_factura: ["Por facturar", "warn"], parcial: ["Factura parcial", "warn"], facturada: ["Facturada", "ok"] };
export function Etapa({ valor }) {
  const e = ETAPAS_VENTA.find(([k]) => k === valor);
  return <span className={`estado estado-${TONO_ETAPA[valor] || "neutral"}`} title={e?.[2]}>{e?.[1] || valor}</span>;
}
export function EstadoFactura({ valor }) {
  const [txt, tono] = FACTURA[valor] || [valor, "neutral"];
  return <span className={`estado estado-${tono}`}>{txt}</span>;
}
// Línea de pasos: registrada → en compra → listos → despachada → entregada
export function Recorrido({ etapa }) {
  const i = ETAPAS_VENTA.findIndex(([k]) => k === etapa);
  return (
    <div className="recorrido">
      {ETAPAS_VENTA.map(([k, t], n) => (
        <div key={k} className={`paso ${n < i ? "hecho" : n === i ? "actual" : ""}`} title={ETAPAS_VENTA[n][2]}>
          <span className="paso-num">{n < i ? "✓" : n + 1}</span>{t}
        </div>
      ))}
    </div>
  );
}

// Categoría del catálogo: lista desplegable con las existentes y opción de crear una nueva.
// (Antes era un campo con sugerencias que solo mostraba las que calzaban con lo escrito.)
export function SelectorCategoria({ value, onChange, categorias }) {
  const lista = (categorias || []).map((c) => c.categoria).filter(Boolean);
  const [nueva, setNueva] = useState(false);
  const enLista = lista.includes(value);
  if (nueva || (value && !enLista && lista.length)) {
    return (
      <div style={{ display: "flex", gap: 6 }}>
        <input autoFocus style={{ flex: 1, minWidth: 0 }} value={value || ""} placeholder="Nueva categoría" onChange={(e) => onChange(e.target.value.toUpperCase())} />
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setNueva(false); onChange(""); }} title="Volver a la lista">Lista</button>
      </div>
    );
  }
  return (
    <select value={enLista ? value : ""} onChange={(e) => (e.target.value === "__nueva" ? (setNueva(true), onChange("")) : onChange(e.target.value))}>
      <option value="">— Elegir categoría —</option>
      {lista.map((c) => <option key={c} value={c}>{c}</option>)}
      <option value="__nueva">+ Nueva categoría…</option>
    </select>
  );
}

// --- Avisos del sistema (reemplazan confirm() y prompt() del navegador) -----------------------------
// Uso: if (!(await confirmar("¿Eliminar X?", { peligro: true, boton: "Eliminar" }))) return;
//      const motivo = await pedirTexto("¿Por qué se rechazó?", { placeholder: "precio, plazo..." }); // null = canceló
// Una sola ventana para todo el sistema; <Avisos /> se monta una vez en App.
let abrirAviso = null;
const mostrarAviso = (op) => new Promise((resolve) => {
  if (!abrirAviso) { resolve(op.texto ? window.prompt(op.mensaje, op.valor || "") : window.confirm(op.mensaje)); return; }
  abrirAviso({ ...op, resolve });
});
export const confirmar = (mensaje, opciones = {}) => mostrarAviso({ mensaje, ...opciones });
export const pedirTexto = (mensaje, opciones = {}) => mostrarAviso({ mensaje, texto: true, ...opciones });
// Elegir entre varias opciones: [{ valor, texto }] -> el valor elegido o null
export const elegir = (mensaje, eleccion, opciones = {}) => mostrarAviso({ mensaje, eleccion, ...opciones });

export function Avisos() {
  const [op, setOp] = useState(null);
  const [valor, setValor] = useState("");
  useEffect(() => { abrirAviso = (o) => { setValor(o.valor || ""); setOp(o); }; return () => { abrirAviso = null; }; }, []);
  if (!op) return null;
  const cerrar = (resultado) => { op.resolve(resultado); setOp(null); };
  if (op.eleccion) {
    return (
      <Modal titulo={`// ${op.titulo || "Elegir"}`} onClose={() => cerrar(null)} ancho={520}
        footer={<>
          <button className="btn btn-ghost" onClick={() => cerrar(null)}>Cancelar</button>
          {op.eleccion.map((o, k) => <button key={o.valor} className={`btn ${k === op.eleccion.length - 1 ? "btn-primary" : "btn-ghost"}`} onClick={() => cerrar(o.valor)}>{o.texto}</button>)}
        </>}>
        <div style={{ whiteSpace: "pre-line", fontSize: 14, lineHeight: 1.5 }}>{op.mensaje}</div>
      </Modal>
    );
  }
  const aceptar = () => {
    if (op.texto && op.obligatorio && !valor.trim()) return;
    cerrar(op.texto ? valor.trim() : true);
  };
  return (
    <Modal titulo={`// ${op.titulo || (op.texto ? "Indica el detalle" : "Confirmar")}`} onClose={() => cerrar(op.texto ? null : false)} ancho={520}
      footer={<>
        <button className="btn btn-ghost" onClick={() => cerrar(op.texto ? null : false)}>Cancelar</button>
        <button className={`btn ${op.peligro ? "btn-danger" : "btn-primary"}`} autoFocus={!op.texto} disabled={op.texto && op.obligatorio && !valor.trim()} onClick={aceptar}>{op.boton || "Aceptar"}</button>
      </>}>
      <div style={{ whiteSpace: "pre-line", fontSize: 14, lineHeight: 1.5 }}>{op.mensaje}</div>
      {op.texto && op.sugerencias && (
        <div className="chips" style={{ marginTop: 12 }}>
          {op.sugerencias.map((s) => <button key={s} type="button" className={`chip ${valor === s ? "activo" : ""}`} onClick={() => setValor(s)}>{s}</button>)}
          <button type="button" className={`chip ${valor && !op.sugerencias.includes(valor) ? "activo" : ""}`} onClick={() => { setValor(""); setTimeout(() => document.getElementById("aviso-texto")?.focus(), 0); }}>Otro…</button>
        </div>
      )}
      {op.texto && (
        <div className="field" style={{ marginTop: 12 }}>
          <input id="aviso-texto" autoFocus={!op.sugerencias} value={valor} placeholder={op.placeholder || ""} onChange={(e) => setValor(e.target.value)} onKeyDown={(e) => e.key === "Enter" && aceptar()} />
        </div>
      )}
    </Modal>
  );
}

// Motivo de rechazo de una cotización: opciones rápidas u "Otro" con texto
export const MOTIVOS_RECHAZO = ["Fuera de plazo", "Adj. a otro proveedor", "Eliminada"];
export const motivoRechazo = (nombre) => pedirTexto(`¿Por qué se rechazó la ${nombre}?`, {
  titulo: "Cotización rechazada", sugerencias: MOTIVOS_RECHAZO, placeholder: "Elige una opción o escribe otro motivo", boton: "Marcar rechazada", obligatorio: true,
});

// Pedido a proveedor: qué líneas incluir (si todas tienen precio, o ninguna, no se pregunta)
export const modoPedido = async (items) => {
  const tot = (items || []).length;
  const sin = (items || []).filter((i) => !(Number(i.costo) > 0)).length;
  if (!sin || sin === tot) return "todas";
  return elegir("¿Qué líneas van en el pedido?\nEl Excel sale sin nuestros valores, con una hoja General y una hoja por especialidad (pinturas, eléctrico, gasfitería...).",
    [{ valor: "todas", texto: `Todas las líneas (${tot})` }, { valor: "sin_precio", texto: `Solo sin precio (${sin})` }], { titulo: "Pedido a proveedor" });
};

// Reparto de una línea de factura entre ventas (la misma factura puede cubrir productos de varias ventas).
// l.ventas_pendientes: [{ venta_id, numero, cliente, falta }]; l.reparto: [{ venta_id | null, cantidad }]
export function RepartoLinea({ l, onChange }) {
  if (!l.producto || l.producto.id !== l.reparto_de) return null;
  const cands = [...(l.ventas_pendientes || [])];
  for (const r of l.reparto || []) if (r.venta_id && !cands.some((c) => c.venta_id === r.venta_id)) cands.push({ venta_id: r.venta_id, numero: `venta ${r.venta_id}`, falta: 0 });
  if (!cands.length) return <div className="mini" style={{ color: "var(--warn)" }}>Ninguna venta en curso lo necesita: queda como compra sin venta</div>;
  const cant = Number(l.cantidad) || 0;
  const de = (vid) => Number((l.reparto || []).find((r) => r.venta_id === vid)?.cantidad || 0);
  const suma = cands.reduce((s, c) => s + de(c.venta_id), 0);
  const sin = cant - suma;
  const cambiar = (vid, v) => {
    const otros = (l.reparto || []).filter((r) => r.venta_id !== vid && r.venta_id);
    onChange([...otros, { venta_id: vid, cantidad: Math.max(0, Number(v) || 0) }].filter((r) => r.cantidad > 0));
  };
  const sencillo = cands.length === 1 && de(cands[0].venta_id) === cant;
  return (
    <div className="mini reparto-linea">
      {sencillo ? <>→ {cands[0].numero}{cands[0].cliente ? ` · ${cands[0].cliente}` : ""}</> : <>
        <span>Para:</span>
        {cands.map((c) => (
          <label key={c.venta_id} title={c.cliente || ""}>{c.numero}{c.cliente ? ` ${String(c.cliente).replace(/^(I\.?\s*)?MUNICIPALIDAD DE /i, "Muni ").slice(0, 18)}` : ""}{c.falta ? ` (falta ${c.falta})` : ""}
            <input type="number" min="0" className="qty-input" style={{ width: 56 }} value={de(c.venta_id)} onChange={(e) => cambiar(c.venta_id, e.target.value)} /></label>
        ))}
        {sin > 0 && <span>· sin venta: {sin}</span>}
        {sin < 0 && <span style={{ color: "var(--danger)" }}>· reparte {suma} y la línea trae {cant}</span>}
      </>}
    </div>
  );
}
// Reparto que se manda al registrar (lo que no se asignó queda sin venta)
// --- Presentación de compra (bidón 5 L = 5 litros, rollo 50 m = 50 metros, caja 100 = 100 unidades) ---------------
const UNIDAD_BASE = (u) => { const t = String(u || "").toUpperCase(); return /^L(T|ITRO)/.test(t) ? "LITRO" : /^M(T|ETRO)/.test(t) && !/^M2|^M3/.test(t) ? "METRO" : /^K(G|ILO)/.test(t) ? "KILO" : /^UN/.test(t) ? "UNIDAD" : t; };
const factorDe = (l) => (Number(l.factor) > 0 ? Number(l.factor) : 1);
// Medida de un producto por su nombre (25 M, 25 KG, 20 L, CAJA 100 UN, "X MT" = 1 M)
const UMED = { M: "M", MT: "M", MTS: "M", MTR: "M", METRO: "M", METROS: "M", KG: "KG", KILO: "KG", KILOS: "KG", L: "L", LT: "L", LTS: "L", LITRO: "L", LITROS: "L", UN: "UN", UND: "UN", UNID: "UN", UNIDAD: "UN", UNIDADES: "UN", "C/U": "UN" };
export function medidaDe(nombre) {
  const t = sinTildes(String(nombre || "")).toUpperCase().replace(/\./g, " ").trim();
  if (/\b(?:X|POR)\s*(?:MT|MTS|MTR|METRO|M)$/.test(t) || /\bPOR METRO\b/.test(t)) return { n: 1, u: "M" };
  const caja = t.match(/\b(?:CAJA|BOLSA|PACK|PAQUETE|PAQ|DISPLAY)\s*(?:DE|X|C\/)?\s*(\d{2,5})\b/);
  if (caja) return { n: Number(caja[1]), u: "UN" };
  const todas = [...t.matchAll(/(\d+(?:,\d+)?)\s*(MTS|MTR|METROS|METRO|MT|M|KG|KILOS|KILO|LTS|LT|LITROS|LITRO|L|UNIDADES|UNID|UN)\b/g)];
  const m = todas[todas.length - 1];
  return m ? { n: Number(m[1].replace(",", ".")), u: UMED[m[2]] } : null;
}
// Factura en metros/kilos/litros/unidades y producto del catálogo con medida mayor (rollo 25 m, caja 100 un): "25 de la factura = 1"
// Precio por unidad del catálogo muy distinto al actual (menos del 40% o más de 2,5 veces): se frena hasta convertir o confirmar
export function precioDudoso(l) {
  if (l.omitir || l.accion !== "existente" || !l.producto || l.precio_confirmado) return null;
  const cat = Number(l.producto.precio_compra) || 0, f = Number(l.factor) > 0 ? Number(l.factor) : 1;
  const unit = (Number(l.precio_neto) || 0) / f;
  if (!cat || !unit) return null;
  const r = unit / cat;
  return r < 0.4 || r > 2.5 ? { unit, cat, r } : null;
}
export function sugerenciaMedida(l, producto) {
  const uf = UMED[String(l.unidad || "").trim().toUpperCase().replace(/\.$/, "")];
  const mp = producto && medidaDe(producto.nombre);
  return uf && mp && mp.u === uf && mp.n > 1 ? { n: mp.n, u: uf } : null;
}
// Al elegir "Es para:" una línea del pedido o de la venta: ese producto, y el factor que dice la descripción si calza la unidad
export function elegirPara(l, item, productos) {
  if (!item) return { para: "", decidir: false };
  const p = productos.find((x) => x.id === item.producto_id) || { id: item.producto_id, nombre: item.nombre, unidad: item.unidad };
  const s = l.factor_sugerido;
  const calza = s && (UNIDAD_BASE(p.unidad) === s.unidad || UNIDAD_BASE(item.unidad) === s.unidad);
  const factor = factorDe(l) === 1 && calza ? s.factor : factorDe(l);
  // Si lo que trae el documento no es exactamente el producto con que se cotizó, se decide: el mismo o uno nuevo
  const decidir = !(l.producto && l.producto.id === p.id && l.calce !== "parecido");
  return { para: item.clave, accion: "existente", producto: { id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, precio_compra: Number(p.precio_compra) || 0, proveedor: p.proveedor }, calce: "exacto", factor, decidir };
}
// Lo que se manda al registrar: cantidad y precio en unidad base, y lo que el sistema debe recordar
export function presentacionParaEnviar(l, reparto) {
  const f = factorDe(l);
  const cant = Number(l.cantidad) || 0; const precio = Number(l.precio_neto) || 0;
  const aprender = l.accion === "existente" && l.producto && (f !== 1 || l.para || l.aprendido) ? { codigo_proveedor: l.codigo_proveedor || null, descripcion: l.descripcion, factor: f } : undefined;
  const para = /^[ovc]\d+$/.test(l.para || "") ? { tipo: { o: "orden", v: "venta", c: "complemento" }[l.para[0]], indice: Number(l.para.slice(1)) } : undefined;
  return {
    cantidad: Math.round(cant * f * 1000) / 1000, precio: f !== 1 ? precio / f : precio, aprender, para,
    precio_confirmado: l.precio_confirmado || undefined,
    presentacion: f !== 1 ? `${cant} × ${f} (${l.descripcion})` : undefined,
    reparto: reparto && f !== 1 ? reparto.map((r) => ({ ...r, cantidad: r.cantidad * f })) : reparto,
  };
}
// Al leer el documento: cada línea se conecta con la línea del pedido o de la venta que le corresponde.
// - Si el producto propuesto está en el pedido/venta, es ese (aunque el calce sea "parecido": es lo que compramos).
// - Si no, se busca entre los candidatos uno que esté en el pedido/venta y aún no tenga línea.
// - Si la descripción trae la presentación (5 LT, 2,23 M2…) y calza con la unidad, se pone el factor.
// Palabras que identifican el producto (sin tildes, sin relleno): "MAD-GUARDAPOLVO RODON FINGER 3/4" → GUARDAPOLVO, RODON, FINGER, 3/4
const RELLENO = new Set(["DE", "DEL", "CON", "PARA", "SIN", "LOS", "LAS", "UNA", "UND", "UNID", "UNIDAD", "MM", "MT", "MTS", "CM", "KG", "LT", "X"]);
// Sinónimos de ferretería (se comparan como la misma palabra) y plurales (ABRAZADERAS = ABRAZADERA)
const SINONIMOS = { MARCO: "ARCO", HUINCHA: "CINTA", TAPE: "CINTA", TEIPE: "CINTA", CANERIA: "TUBERIA", CANO: "TUBO", TUBOS: "TUBO", LLAVE: "LLAVE", VALVULA: "LLAVE",
  PERNO: "PERNO", TORNILLO: "TORNILLO", BROCA: "BROCA", ESCOBA: "ESCOBILLON", HUINCHAS: "CINTA", CEMENTO: "CEMENTO", PEGAMENTO: "ADHESIVO", ADHESIVO: "ADHESIVO", MANGUERA: "MANGUERA", SILICONA: "SELLANTE", SELLADOR: "SELLANTE", TEFLON: "TEFLON" };
const canon = (w) => { const b = w.length > 4 && /[A-Z]S$/.test(w) && !/\d/.test(w) ? w.replace(/ES$/, (m, i) => (/[LNRD]ES$/.test(w) ? "" : "E")).replace(/S$/, "") : w; return SINONIMOS[w] || SINONIMOS[b] || b; };
// "60L/H" = "60 L/H" (número pegado a su unidad)
const palabrasDe = (t) => sinTildes(String(t || "")).toUpperCase().replace(/(\d)(L\/H|MM|MTS?|CM|KG|LTS?|CC|GR|M|L|W|V)(?![A-Z0-9])/g, "$1 $2").replace(/[^A-Z0-9/.,]+/g, " ").split(" ")
  .filter((w) => w && !RELLENO.has(w) && (w.length >= 3 || /\d/.test(w))).map(canon);
// Qué tanto se parece la línea del documento a una línea del pedido o de la venta: palabras en común, y mucho más
// si coincide la primera palabra de lo pedido (lo que es: GUARDAPOLVO no es JUNQUILLO aunque ambos sean "pino finger 3/4")
// Palabras pegadas o separadas cuentan igual: "MICRO JET" = "MICROJET"
const conPegadas = (ws) => { const r = new Set(ws); for (let i = 0; i < ws.length - 1; i++) if (!/\d/.test(ws[i] + ws[i + 1])) r.add(ws[i] + ws[i + 1]); return r; };
function parecidoA(desc, nombre) {
  const da = palabrasDe(desc);
  const a = conPegadas(da);
  const b = palabrasDe(nombre);
  // palabra de lo pedido presente en la factura, o pegada/separada (MICROJET ↔ MICRO JET)
  const esta = (w) => a.has(w);
  let comunes = b.filter(esta).length;
  // pares separados en lo pedido que en la factura vienen pegados
  for (let i = 0; i < b.length - 1; i++) if (!esta(b[i]) && !esta(b[i + 1]) && a.has(b[i] + b[i + 1])) comunes += 1;
  const sustantivo = b.find((w) => !/\d/.test(w));
  const k = b.indexOf(sustantivo);
  const sus = !!sustantivo && (a.has(sustantivo) || (k >= 0 && k < b.length - 1 && a.has(sustantivo + b[k + 1])) || [...da].some((w, i) => da[i + 1] && w + da[i + 1] === sustantivo));
  return { comunes, sustantivo: sus };
}

export function prepararLineas(lineas, items, productos) {
  const usados = new Set();
  // Si varias líneas tienen el mismo producto, va a la que más se parece por nombre y cantidad (no a la primera)
  const libre = (pid, l) => {
    const cand = items.filter((x) => x.producto_id === pid && !usados.has(x.clave));
    if (cand.length < 2) return cand[0];
    const cant = (Number(l.cantidad) || 0) * (Number(l.factor) || 1);
    const pts = (x) => { const pa = parecidoA(l.descripcion, x.nombre); return pa.comunes + (pa.sustantivo ? 3 : 0) + (Math.abs(Number(x.cantidad) - cant) < 0.001 ? 2 : 0); };
    return cand.reduce((a, b) => (pts(b) > pts(a) ? b : a));
  };
  const conectar = (l, it, prod) => {
    usados.add(it.clave);
    const base = { ...l, accion: "existente", producto: prod, calce: prod?.id === l.producto?.id ? l.calce : "parecido" };
    return Number(l.factor) > 1 ? { ...base, para: it.clave, decidir: base.calce === "parecido" } : { ...base, ...elegirPara(base, it, productos), calce: base.calce };
  };
  // 1° lo exacto: la línea trae el mismo producto que está en el pedido o la venta
  const salida = lineas.map((l) => {
    if (!l.producto || l.calce === "parecido") return null;
    const it = libre(l.producto.id, l);
    return it ? conectar(l, it, l.producto) : null;
  });
  // 2° lo parecido: la línea del pedido o la venta que más se parece por su descripción (lo que pidió el cliente);
  // un candidato del catálogo suma, pero lo que manda es que sea lo mismo (GUARDAPOLVO con GUARDAPOLVO)
  return lineas.map((l, n) => {
    if (salida[n]) return salida[n];
    const cands = new Set([l.producto?.id, ...(l.candidatos || []).map((c) => c?.id)].filter(Boolean));
    let mejor = null;
    for (const it of items) {
      if (usados.has(it.clave)) continue;
      if (conflictoMedidas(l.descripcion, it.nombre)) continue; // otra medida: no es lo que se pidió
      const pa = parecidoA(l.descripcion, it.nombre);
      const enCands = cands.has(it.producto_id);
      const puntos = pa.comunes + (pa.sustantivo ? 3 : 0) + (enCands ? 1 : 0);
      const vale = pa.sustantivo || (enCands && pa.comunes >= 1);
      if (vale && (!mejor || puntos > mejor.puntos)) mejor = { it, puntos };
    }
    if (!mejor) return l;
    const prod = productos.find((x) => x.id === mejor.it.producto_id) || (l.candidatos || []).find((c) => c?.id === mejor.it.producto_id) || { id: mejor.it.producto_id, nombre: mejor.it.nombre, unidad: mejor.it.unidad };
    return conectar(l, mejor.it, prod);
  });
}

// usados: clave → [{ fila, cant }] de las OTRAS filas (para marcar lo ya elegido y no repetirlo)
export function PresentacionLinea({ l, items = [], complementos = [], productos, onChange, usados = {}, onSobraInventario }) {
  const f = factorDe(l);
  const u = l.producto ? UNIDAD_BASE(l.producto.unidad) : "";
  const s = l.factor_sugerido;
  const cant = Number(l.cantidad) || 0;
  const itPara = items.find((x) => x.clave === l.para);
  const pPara = itPara && (productos.find((x) => x.id === itPara.producto_id) || { id: itPara.producto_id, nombre: itPara.nombre });
  // Otras filas de esta factura que van a la misma línea de la venta: las de más arriba se cuentan primero
  const otrasF = (l.para && usados[l.para]) || [];
  const antesF = otrasF.filter((z) => z.antes); const despuesF = otrasF.filter((z) => !z.antes);
  const yaAntes = Math.round(antesF.reduce((a, z) => a + z.cant, 0) * 1000) / 1000;
  const vienenDespues = Math.round(despuesF.reduce((a, z) => a + z.cant, 0) * 1000) / 1000;
  const filas = (zs) => zs.map((z) => z.fila).join(", ");
  return (
    <div className="mini" style={{ marginTop: 4 }}>
      {l.decidir && pPara && <div className="aviso" style={{ margin: "4px 0", padding: "6px 8px" }}>
        <strong>¿Lo comprado es el mismo producto del catálogo con que se cotizó?</strong>
        <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 4 }}>
          <button className="btn btn-ghost btn-sm" style={{ textAlign: "left" }} onClick={() => onChange({ accion: "existente", producto: { id: pPara.id, codigo: pPara.codigo, nombre: pPara.nombre, unidad: pPara.unidad, precio_compra: Number(pPara.precio_compra) || 0, proveedor: pPara.proveedor }, decidir: false })}>Sí, el mismo: guardar el precio en N° {pPara.codigo} {pPara.nombre}</button>
          <button className="btn btn-ghost btn-sm" style={{ textAlign: "left" }} onClick={() => onChange({ accion: "nuevo", nuevo: { ...(l.nuevo || {}), nombre: String(l.descripcion).toUpperCase(), unidad: (l.unidad || "UNIDAD").toUpperCase() }, decidir: false })}>No, crear producto nuevo: {String(l.descripcion).toUpperCase()}</button>
          <button className="btn btn-ghost btn-sm" style={{ textAlign: "left" }} onClick={() => onChange({ accion: "existente", decidir: false })}>Es otro del catálogo (lo elijo arriba)</button>
        </div>
        <div style={{ marginTop: 3 }}>En los tres casos la compra queda para «{itPara.nombre}» de la venta.</div>
      </div>}
      {(items.length > 0 || complementos.length > 0) && !["inventario", "gasto"].includes(l.destino?.tipo) && <div style={{ display: "flex", gap: 4, alignItems: "center" }}>Es para:
        <select className="select-linea" style={{ flex: 1, padding: "2px 4px" }} value={l.para || ""} onChange={(e) => {
          const v = e.target.value;
          // Complemento de una línea (ej. bisagras de la puerta): el producto queda como está y se agrega a la venta sin precio
          if (v.startsWith("c")) onChange({ para: v, decidir: false });
          else onChange(elegirPara(l, items.find((x) => x.clave === v), productos));
        }}>
          <option value="">— como está —</option>
          {(() => {
            // Pendientes arriba (por grupo); lo ya elegido en otras filas o ya comprado completo va abajo, separado y SIN bloquear (se puede corregir)
            const info = (x) => { const u = usados[x.clave] || []; const cub = u.reduce((s2, z) => s2 + z.cant, 0); return { u, quedan: Math.round((Number(x.cantidad) - (Number(x.recibido) || 0) - cub) * 1000) / 1000 }; };
            const todos = items.map((x) => ({ x, ...info(x) }));
            const hecho = (o) => o.x.clave !== l.para && ((o.u.length > 0 && o.quedan <= 0) || (Number(o.x.recibido) > 0 && Number(o.x.recibido) >= Number(o.x.cantidad)));
            const texto = (o) => { const { x, u, quedan } = o;
              const extra = x.recibido > 0 ? ` (ya llegaron ${x.recibido} en ${x.en_compra.filter((c) => c.recibida).map((c) => c.numero).join(", ")})` : x.en_compra?.length ? ` (pedido en ${x.en_compra.map((c) => c.numero).join(", ")})` : "";
              const fila = u.length ? ` — en fila ${u.map((z) => z.fila).join(", ")}` : "";
              const resto = (u.length || x.recibido > 0) && quedan > 0 ? ` · quedan ${quedan}` : "";
              const tag = String(x.clave).startsWith("v") && !(x.recibido > 0) && !x.en_compra?.length && !u.length ? " · [por comprar]" : String(x.clave).startsWith("q") ? " · [pedido, por llegar]" : "";
              return `${hecho(o) ? "✓ " : ""}${x.etiqueta}: ${x.nombre} · ${x.cantidad} ${x.unidad || ""}${extra}${resto}${tag}${fila}`; };
            const pend = todos.filter((o) => !hecho(o)), listos = todos.filter(hecho);
            return <>
              {[...new Set(pend.map((o) => o.x.grupo || ""))].map((g) => {
                const op = pend.filter((o) => (o.x.grupo || "") === g).map((o) => <option key={o.x.clave} value={o.x.clave}>{texto(o)}</option>);
                return g ? <optgroup key={g} label={g}>{op}</optgroup> : op;
              })}
              {listos.length > 0 && <optgroup label="━━ Ya elegidas en otra fila o ya compradas (se pueden elegir igual) ━━">
                {listos.map((o) => <option key={o.x.clave} value={o.x.clave}>{texto(o)}</option>)}
              </optgroup>}
            </>;
          })()}
          {complementos.length > 0 && <optgroup label="━━ ★ COMPLEMENTO DE… (producto EXTRA que va con esa línea, sin precio al cliente) ━━">
            {complementos.map((x) => <option key={`c${x.k}`} value={`c${x.k}`}>★ complemento de: {x.nombre}</option>)}
          </optgroup>}
        </select></div>}
      {(() => { const it = items.find((x) => x.clave === l.para); if (!it?.en_compra?.length) return null;
        const pend = it.en_compra.filter((c) => !c.recibida); const rec = it.en_compra.filter((c) => c.recibida);
        return <>
          {pend.length > 0 && <div className="aviso-fuera" style={{ color: "var(--success)" }}>✓ Se compra aquí · se quita de {pend.map((c) => `${c.numero} (${c.proveedor || "—"}, ${c.estado === "borrador" ? "borrador" : "enviada"})`).join(", ")}
            {pend.some((c) => c.queda_vacia) && <> · {pend.filter((c) => c.queda_vacia).map((c) => c.numero).join(", ")} queda vacía y {pend.some((c) => c.queda_vacia && c.estado !== "borrador") ? "se pide a gerencia anularla (avisar al proveedor)" : "se elimina"}</>}</div>}
          {rec.length > 0 && (it.recibido > 0 && it.recibido < it.cantidad
            ? <div className="aviso-fuera" style={{ color: "var(--success)" }}>✓ Ya llegaron {it.recibido} de {it.cantidad} en {rec.map((c) => c.numero).join(", ")}: esta factura suma al resto</div>
            : <div className="aviso-fuera" style={{ color: "var(--warn)" }}>⚠ Ya se compró en {rec.map((c) => `${c.numero} (${c.proveedor || "—"})`).join(", ")}: revisa que no se esté comprando dos veces.</div>)}
        </>; })()}
      {yaAntes > 0 && <div className="aviso-fuera" style={{ color: "var(--accent)" }}>ℹ La fila {filas(antesF)} ya pone {String(yaAntes).replace(".", ",")} para esta misma línea: aquí se cuenta solo lo que falta después de eso</div>}
      {(() => { const it = items.find((x) => x.clave === l.para); if (!it || !l.descripcion) return null; const pa = parecidoA(l.descripcion, it.nombre);
        return pa.comunes <= 1 && !pa.sustantivo ? <div className="aviso-fuera" style={{ color: "var(--warn)" }}>⚠ «{it.nombre}» no se parece a esta línea de la factura: revisa «Es para»</div> : null; })()}
      {String(l.para || "").startsWith("c") && <div className="complemento-elegido">★ COMPLEMENTO de «{complementos.find((x) => `c${x.k}` === l.para)?.nombre}»: se agrega a la venta sin precio para el cliente; su costo es de la venta.</div>}
      {l.accion === "existente" && l.producto && (() => {
        // Sentido: "1 de la factura = N del catálogo" (1 pack = 12 cintas) o "N de la factura = 1 del catálogo" (100 tornillos = 1 caja; 25 m = 1 rollo)
        const inv = l.factor_modo === "inv" || (l.factor_modo !== "dir" && f < 1);
        const nInv = l.factor_n ?? (f < 1 ? Math.round((1 / f) * 1000) / 1000 : "");
        const sm = l.envase_auto || l.envase_ok ? null : sugerenciaMedida(l, productos.find((x) => x.id === l.producto.id) || l.producto);
        const usarMedida = () => onChange({ factor_modo: "inv", factor_n: sm.n, factor: 1 / sm.n });
        const precioU = Math.round((Number(l.precio_neto) || 0) / f);
        // "¿Cómo viene en la factura?": tres opciones en palabras, cada una con su resultado (cantidad, precio por unidad
        // del catálogo y si completa lo pedido), para no confundir "1 de la factura = 2" con "2 de la factura = 1".
        const modo = f === 1 && l.factor_modo !== "inv" && !(Number(l.factor) > 1) ? "uno" : inv ? "inv" : "dir";
        const nVal = modo === "inv" ? Number(nInv) || 2 : modo === "dir" ? Number(l.factor) || 2 : Number(l.factor_n) || 2;
        const itP = items.find((x) => x.clave === l.para) || items.find((x) => x.producto_id === l.producto.id);
        const pide = itP ? Math.max(0, Math.round((Number(itP.cantidad) - (Number(itP.recibido) || 0) - (itP.clave === l.para ? yaAntes : 0)) * 1000) / 1000) : null;
        const nf = (x) => String(Math.round(x * 1000) / 1000).replace(".", ",");
        const pu = (u || "unidad").toLowerCase();
        const opcion = (m, texto, cantR, precioR) => {
          const calza = pide != null && Math.abs(cantR - pide) < 0.001;
          return <label key={m} className={`opcion-unidad ${modo === m ? "elegida" : ""}`}>
            <input type="radio" name={`unid-${l.i}`} checked={modo === m} onChange={() => onChange(m === "uno" ? { factor_modo: "dir", factor: 1, factor_n: undefined } : m === "dir" ? { factor_modo: "dir", factor: nVal, factor_n: undefined } : { factor_modo: "inv", factor_n: nVal, factor: 1 / nVal })} />
            <span>{texto}<div className="mini">→ entran <strong>{nf(cantR)} {pu}</strong> a <strong>{fmt(precioR)}</strong> c/u{pide != null && (calza ? <span style={{ color: "var(--success)" }}> · ✓ completa lo pedido ({nf(pide)})</span> : <span style={{ color: "var(--warn)" }}> · {yaAntes > 0 ? `faltan ${nf(pide)} (después de la fila ${filas(antesF)})` : `pediste ${nf(pide)}`}</span>)}</div></span>
          </label>;
        };
        const inputN = (m) => <input className="qty-input" style={{ width: 50 }} type="number" min="1" step="any" value={modo === m ? (m === "inv" ? nInv : l.factor) : nVal}
          onClick={(e) => e.stopPropagation()} onChange={(e) => { const n = Number(e.target.value); onChange(m === "inv" ? { factor_modo: "inv", factor_n: e.target.value, factor: n > 0 ? 1 / n : 1 } : { factor_modo: "dir", factor: e.target.value }); }} />;
        const pn = Number(l.precio_neto) || 0;
        return <div className="como-viene">
          <div className="mini"><strong>¿Cómo viene en la factura?</strong> ({nf(cant)} a {fmt(pn)} c/u · el catálogo lo cuenta en {pu})</div>
          {opcion("uno", <>Igual que el catálogo: 1 de la factura = 1 {pu}</>, cant, pn)}
          {opcion("dir", <>Cada una de la factura trae {inputN("dir")} {pu} <span className="mini">(ej. 1 pack = 12 cintas)</span></>, cant * nVal, Math.round(pn / nVal))}
          {opcion("inv", <>Se necesitan {inputN("inv")} de la factura para 1 {pu} <span className="mini">(ej. 2 pomeles = 1 par)</span></>, cant / nVal, Math.round(pn * nVal))}
          {modo !== "uno" && <div className="como-viene-total">Entran: {nf(cant * f)} {pu} · {fmt(precioU)} c/u · {fmt(Math.round(cant * pn))}</div>}
          {f === 1 && sm && <button className="btn btn-sm btn-gestionar" style={{ marginTop: 4, whiteSpace: "normal", textAlign: "left", maxWidth: "100%" }} onClick={usarMedida}>usar: {sm.n} {sm.u === "M" ? "metros" : sm.u === "KG" ? "kilos" : sm.u === "L" ? "litros" : "unidades"} de la factura = 1 «{l.producto.nombre.slice(0, 40)}»</button>}
          {f === 1 && s && !sm && !l.envase_auto && !l.envase_ok && <button className="link" onClick={() => onChange({ factor_modo: "dir", factor: s.factor })}>usar × {String(s.factor).replace(".", ",")} ({String(s.factor).replace(".", ",")} {s.unidad} según la descripción)</button>}
          {l.aprendido && <span title="Lo recordó de una factura anterior de este proveedor">· aprendido</span>}
        </div>; })()}
      {(() => { const it0 = items.find((x) => x.clave === l.para) || (l.producto && items.find((x) => x.producto_id === l.producto.id)); if (!it0) return null; const c = Math.round(cant * f * 1000) / 1000;
        // Lo que ya llegó en otra compra se descuenta: se compara con lo que falta
        const otras = it0.clave === l.para ? yaAntes : 0;
        const it = (it0.recibido > 0 && it0.recibido < it0.cantidad) || otras > 0 ? { ...it0, cantidad: Math.max(0, Math.round((it0.cantidad - (it0.recibido < it0.cantidad ? Number(it0.recibido) || 0 : 0) - otras) * 1000) / 1000) } : it0;
        const cubreDespues = it0.clave === l.para && c < it.cantidad && vienenDespues >= it.cantidad - c - 0.001;
        if (c < it.cantidad && !Number.isInteger(c) && c >= it.cantidad * 0.97) return <div style={{ color: "var(--success)" }}>✓ completa lo pedido ({String(c).replace(".", ",")} de {it.cantidad}, por la presentación)</div>;
        return c > it.cantidad ? <div style={{ color: "var(--warn)" }}>⚠ se compraron {c} {u.toLowerCase()}, {otras > 0 ? `faltaban ${it.cantidad} (la fila ${filas(antesF)} ya puso ${String(otras).replace(".", ",")})` : `se pidieron ${it.cantidad}`}: sobran {Math.round((c - it.cantidad) * 1000) / 1000}, es compra extra{onSobraInventario && <> <button className="btn btn-ghost btn-xs" title="Divide la línea: lo pedido queda en la venta y lo que sobra entra a 📦 Inventario con su costo" onClick={() => onSobraInventario(Math.round((c - it.cantidad) * 1000) / 1000, f)}>📦 Pasar {String(Math.round((c - it.cantidad) * 1000) / 1000).replace(".", ",")} a inventario</button></>}</div>
          : c < it.cantidad ? (cubreDespues ? <div style={{ color: "var(--success)" }}>✓ faltan {Math.round((it.cantidad - c) * 1000) / 1000}: los pone la fila {filas(despuesF)}</div>
            : <div style={{ color: "var(--warn)" }}>faltan {Math.round((it.cantidad - c) * 1000) / 1000}: siguen "por comprar"</div>) : <div style={{ color: "var(--success)" }}>✓ completa lo pedido ({it.cantidad})</div>; })()}
    </div>
  );
}

export const repartoParaEnviar = (l) => {
  if (!l.producto || l.producto.id !== l.reparto_de || !(l.reparto || []).length) return undefined;
  const cant = Number(l.cantidad) || 0;
  const r = (l.reparto || []).filter((x) => Number(x.cantidad) > 0).map((x) => ({ venta_id: x.venta_id, cantidad: Number(x.cantidad) }));
  const suma = r.reduce((s, x) => s + x.cantidad, 0);
  if (suma > cant) return undefined;
  if (suma < cant) r.push({ venta_id: null, cantidad: cant - suma });
  return r;
};

// Imprime directo la solicitud de cotización sencilla como hoja HTML: se ajusta al ancho del papel de la impresora
export async function imprimirSolicitud(lineas) {
  const d = await api("/ventas/solicitud-cotizacion", { method: "POST", body: { lineas, estilo: "simple", formato: "datos" } });
  const h = escaparHTML;
  const fact = d.facturacion.map((f) => `<div class="fact">${f.map((t, k) => {
    if (!k) return `<div class="fact-nom">${h(t)}</div>`;
    const m = /^(RUT|Giro):?\s*(.*)$/i.exec(t);
    return m ? `<div><b>${m[1].toUpperCase()}:</b> ${h(m[2])}</div>` : `<div>${h(t)}</div>`;
  }).join("")}</div>`).join("");
  const tabla = (sec) => {
    const llena = sec.lineas.some((l) => l.obs);
    return `<div class="grupo"><h2><span>${h(sec.titulo)}</span><span>${sec.lineas.length} producto(s)</span></h2>
    <table><colgroup><col style="width:30px"><col style="width:18px"><col><col style="width:70px"><col style="width:48px"><col style="width:${llena ? "26%" : "110px"}"></colgroup>
    <thead><tr><th class="num">N°</th><th class="chk"></th><th>Material</th><th class="cen">Unidad</th><th class="num">Cant.</th><th class="obs">${llena ? "Observación interna" : "Observación"}</th></tr></thead><tbody>
    ${sec.lineas.map((l, k) => `<tr><td class="num">${k + 1}</td><td class="chk">☐</td><td>${h(l.nombre)}</td><td class="cen">${h(l.unidad || "")}</td><td class="num">${l.cantidad}</td><td class="obs mini">${h(l.obs || "")}</td></tr>`).join("")}
    </tbody></table></div>`;
  };
  const cuerpo = `<style>.cab{display:flex;justify-content:space-between;gap:16px;margin-bottom:10px}.fact{border:1px solid #999;padding:6px 8px;font-size:9.5px}.fact+.fact{margin-top:6px}.fact-nom{font-weight:bold;font-size:11px}</style>
    <div class="cab"><div style="flex:1"><h1>${h(d.titulo)}</h1><div class="sub">Fecha: ${h(d.fecha)}<br>${d.proyectos.length > 1 ? "Proyectos" : "Proyecto"}: ${h(d.proyectos.join(" · "))}</div></div><div style="width:48%">${fact}</div></div>
    ${d.secciones.map(tabla).join("")}
    ${!d.secciones.length ? "<div class=\"pie\">Todos los productos marcados ya tienen orden de compra.</div>" : ""}`;
  imprimirHTML(nombreArchivo(d.titulo, d.proyectos.join(" "), d.fecha), cuerpo);
}

// Solicitud de cotización a proveedores (lineas: [{ venta_id, indice, cantidad? }]).
// Sencilla (blanco y negro, solo material, unidad y cantidad; lo que ya tiene orden sale bajo "Orden de compra C-00xx"):
// imprimir directo, PDF o Excel. Formal: con logo y colores de la empresa (PDF).
export function BotonesSolicitud({ lineas, notify, sm = true, vacio = "Selecciona los productos para la solicitud de cotización" }) {
  const [abierto, setAbierto] = useState(false);
  const pedir = (accion, estilo = "simple") => {
    const ls = typeof lineas === "function" ? lineas() : lineas;
    if (!ls.length) return notify(vacio, "danger");
    const body = { lineas: ls, estilo, formato: accion === "excel" ? "excel" : "pdf" };
    const p = accion === "imprimir" ? imprimirSolicitud(ls) : descargarPost("/ventas/solicitud-cotizacion", body);
    p.catch((e) => notify(e.message, "danger"));
  };
  const c = `btn btn-ghost${sm ? " btn-sm" : ""}`;
  return !abierto
    ? <button className={c} title="Lista de materiales con cantidades para pedir precio a proveedores (imprimir, PDF o Excel)" onClick={() => setAbierto(true)}>Solicitud de cotización ▸</button>
    : <span className="grupo-botones">
        <span className="mini">Solicitud:</span>
        <button className={c} title="Sencilla, blanco y negro" onClick={() => pedir("imprimir")}>🖨 Imprimir</button>
        <button className={c} onClick={() => pedir("pdf")}>↓ PDF</button>
        <button className={c} onClick={() => pedir("excel")}>↓ Excel</button>
        <button className={c} title="Con logo y colores de la empresa, para enviar formal" onClick={() => pedir("pdf", "formal")}>↓ Formal (logo)</button>
        <button className="link mini" title="Cerrar" onClick={() => setAbierto(false)}>✕</button>
      </span>;
}

// Empresa que compra: a nombre de quién viene la factura. Su IVA se descuenta en esa empresa, así que se elige
// con dos botones bien distintos y un aviso. "detectada" es lo que leyó el sistema en el documento (o null).
const NOMBRE_EMPRESA = { kenott: "Kenott", tactics: "Tactics" };
export function EmpresaCompra({ valor, onChange, detectada = null, ventaEmpresa = null, conDocumento = true }) {
  let aviso;
  if (detectada && valor === detectada) aviso = <span className="ok">✓ La factura viene a nombre de {NOMBRE_EMPRESA[detectada]}: su IVA queda en {NOMBRE_EMPRESA[detectada]}.</span>;
  else if (detectada && valor && valor !== detectada) aviso = <span className="mal">⚠ La factura viene a nombre de {NOMBRE_EMPRESA[detectada]} y elegiste {NOMBRE_EMPRESA[valor]}: el IVA de las dos empresas quedaría descuadrado.</span>;
  else if (!valor) aviso = <span className="mal">⚠ {conDocumento ? "No se ve en el documento a nombre de quién viene. " : ""}Revisa la factura y elige la empresa que compra.</span>;
  else aviso = <span>{conDocumento ? "No se vio en el documento a nombre de quién viene: confirma que sea " : "Confirma que la factura venga a nombre de "}{NOMBRE_EMPRESA[valor]}.</span>;
  return (
    <div className={`field campo-clave empresa-compra ${valor ? "" : "vacio"}`}>
      <label>★ Empresa que compra</label>
      <div className="empresa-botones">
        {["kenott", "tactics"].map((e) => (
          <button key={e} type="button" className={`empresa-btn ${e} ${valor === e ? "activo" : ""}`} onClick={() => onChange(e)}>
            {valor === e ? "● " : "○ "}{NOMBRE_EMPRESA[e]}{detectada === e ? " (en la factura)" : ""}
          </button>
        ))}
      </div>
      <div className="empresa-aviso">
        {aviso}
        {ventaEmpresa && valor && ventaEmpresa !== valor && <div>La venta es de {NOMBRE_EMPRESA[ventaEmpresa]}; esta compra queda en {NOMBRE_EMPRESA[valor]} (puede ser, solo revísalo).</div>}
        <div>Independiente de quién facture la venta, el IVA de esta compra va a la empresa que figura en la factura.</div>
      </div>
    </div>
  );
}

// Aviso de los datos que quedan en la contabilidad (IVA, por pagar): se llenan con la factura en mano
export function AvisoCamposClave() {
  return <div className="aviso-clave">★ Los campos marcados quedan en la contabilidad (IVA y por pagar de cada empresa): revísalos con la factura en mano.</div>;
}

// Control de la suma de las líneas contra el total del documento (neto). Si no cuadra suele ser un descuento
// (o recargo) a todo el documento: el botón lo reparte en el precio de cada línea, en proporción.
export function CuadreDocumento({ control, lineas, onAplicar }) {
  const ref = Number(control?.total_documento) || 0;
  if (!ref) return <span className="mini">El documento no muestra total para comprobar.</span>;
  // Si los precios venían con IVA, el total de referencia es con IVA y las líneas ya están netas
  const suma = Math.round(lineas.reduce((s, l) => s + Number(l.cantidad || 0) * Number(l.precio_neto || 0), 0) * (control.precios_incluyen_iva ? 1.19 : 1));
  const tol = Math.max(2, ref * 0.01);
  if (Math.abs(suma - ref) <= tol) return <span className="estado estado-ok">✓ La suma de las líneas cuadra con el total del documento ({fmt(ref)})</span>;
  const factor = ref / (suma || 1);
  const pct = Math.round(Math.abs(1 - factor) * 1000) / 10;
  return (
    <span className="estado estado-warn" style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      ⚠ La suma de las líneas ({fmt(suma)}) no cuadra con el documento ({fmt(ref)}): diferencia {fmt(Math.abs(suma - ref))} ({pct}%).
      {suma > 0 && pct <= 40 && <button className="btn btn-ghost btn-sm" type="button" onClick={() => onAplicar(factor)}
        title="Si el documento trae un descuento (o recargo) para todo el total, se reparte en el precio de cada línea">
        {factor < 1 ? `Aplicar descuento de ${pct}% a las líneas` : `Aplicar recargo de ${pct}% a las líneas`}</button>}
      <span style={{ fontWeight: 400, textTransform: "none" }}>Si no es un descuento general, revisa la cantidad o el precio de alguna línea.</span>
    </span>
  );
}
// Reparte el factor en los precios netos (redondeados)
export const aplicarFactorPrecios = (lineas, factor) => lineas.map((l) => ({ ...l, precio_neto: Math.round(Number(l.precio_neto || 0) * factor) }));
// Montos del encabezado después de repartir: neto = suma de líneas
export function montosTrasFactor(lineas, control) {
  const neto = Math.round(lineas.reduce((s, l) => s + Number(l.cantidad || 0) * Number(l.precio_neto || 0), 0));
  const iva = Math.round(neto * 0.19);
  return { neto, iva, total: control?.precios_incluyen_iva && control.total_documento ? Math.round(control.total_documento) : neto + iva };
}

// Gasto de una venta o proyecto (combustible, flete, comisión u otro gasto general): con o sin documento.
// Desde la bandeja (con su archivo) o desde el cuadro de compra.
export const TIPOS_GASTO = [["combustible", "Combustible / bencina"], ["flete", "Flete / transporte"], ["herramienta", "Herramienta / insumo"], ["mano_obra", "Mano de obra / pionetas"], ["comision", "Comisión"], ["general", "Otro gasto del proyecto"]];
export function GastoVenta({ inicial = {}, ventas = [], notify, onClose, onListo }) {
  const [g, setG] = useState({
    tipo: inicial.tipo || "combustible", descripcion: inicial.descripcion || "", total: inicial.total ? String(Math.round(inicial.total)) : "",
    tipo_documento: inicial.tipo_documento || "factura", documento: inicial.documento || "", proveedor: inicial.proveedor || "",
    fecha: inicial.fecha || hoyISO(), empresa: inicial.empresa || "", venta_id: inicial.venta_id ? String(inicial.venta_id) : "",
  });
  const [guardando, setGuardando] = useState(false);
  const set = (c) => setG((x) => ({ ...x, ...c }));
  const total = Math.round(Number(g.total) || 0);
  const iva = inicial.gasto_id ? Math.round(Number(inicial.iva) || 0) : g.tipo_documento === "factura" ? Math.round(total - total / 1.19) : 0;
  const venta = ventas.find((v) => String(v.id) === g.venta_id);
  // "Es material de esta venta": en vez de gasto, compra recibida que cubre líneas de la venta
  const [material, setMaterial] = useState(!!inicial.gasto_id);
  const [mat, setMat] = useState({}); // indice → { cantidad, precio }
  // Proveedor: se busca entre los del sistema por parte del nombre o por iniciales ("electrici", "ET" → ELECTRICIDAD TALCA)
  const [provs, setProvs] = useState([]);
  useEffect(() => { api("/proveedores").then((r) => setProvs([...new Set((r || []).map((p) => p.nombre).filter(Boolean))].sort())).catch(() => {}); }, []);
  const lineasV = (venta?.items || []).map((it, k) => ({ ...it, k })).filter((it) => it && !it.complemento_de && it.producto_id);
  const marcadas = Object.entries(mat).filter(([, x]) => x.on);
  // Lista ordenada: buscador, solo lo pendiente (sin lo ya comprado) y filtro por orden pedida
  const [buscaMat, setBuscaMat] = useState("");
  const [filtroMat, setFiltroMat] = useState("pendientes"); // pendientes | todas | C-0141
  const ordenesDe = (l) => (l.compras || []).filter((c) => c.estado === "borrador");
  const ordenesMat = [...new Map(lineasV.flatMap(ordenesDe).map((c) => [c.numero, c])).values()];
  const qMat = buscaMat.trim().toUpperCase();
  // Qué producto de la venta parece ser el gasto (por su descripción): se sugiere y se marca solo, aunque ya esté comprado
  const NO_PAL = new Set(["DE", "LA", "EL", "CON", "PARA", "POR", "EN", "Y", "X", "MM", "MT", "MTS", "UN", "UND", "P"]);
  const palG = (t) => new Set(String(t || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^A-Z0-9]+/).filter((w) => w && !NO_PAL.has(w) && (w.length > 2 || /\d/.test(w))).map((w) => (w.length > 5 && /[A-Z]$/.test(w) ? w.replace(/(ES|S)$/, "") : w)));
  const descG = String(inicial.descripcion || g.descripcion || "").split(" · ")[0];
  const sugeridas = useMemo(() => {
    const mias = palG(descG);
    if (!mias.size || !material) return [];
    return lineasV.map((l) => { const c = [...palG(`${l.descripcion_cliente || ""} ${l.nombre || ""}`)].filter((w) => mias.has(w));
      return { l, puntos: c.length + c.filter((w) => /[A-Z]{4,}/.test(w)).length, letras: c.some((w) => /[A-Z]{3,}/.test(w)) }; })
      .filter((x) => x.letras && x.puntos >= 2).sort((a, b) => b.puntos - a.puntos).slice(0, 3).map((x) => x.l);
  }, [descG, material, lineasV.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const cantDeDesc = (() => { const m = descG.match(/\bx\s*(\d+)\b|\b(\d+)\s*x\b/i); return m ? Number(m[1] || m[2]) : null; })();
  const [sugerida, setSugerida] = useState(false);
  useEffect(() => { // al abrir "Conectar a productos": se marca sola la mejor coincidencia, con su cantidad y el precio repartido
    if (sugerida || !inicial.gasto_id || !sugeridas.length || Object.keys(mat).length) return;
    const l = sugeridas[0];
    setSugerida(true);
    setMat(repartirEn({ [l.k]: { on: true, cantidad: String(cantDeDesc || l.necesita || l.cantidad), precio: "" } }));
  }, [sugeridas]); // eslint-disable-line react-hooks/exhaustive-deps
  const lineasVis = lineasV.filter((l) => mat[l.k]?.on || sugeridas.includes(l) || (
    (filtroMat === "todas" || (filtroMat === "pendientes" ? !["comprado", "stock"].includes(l.estado) : ordenesDe(l).some((c) => c.numero === filtroMat)))
    && (!qMat || `${l.descripcion_cliente || ""} ${l.nombre || ""}`.toUpperCase().includes(qMat))));
  const netoMat = marcadas.reduce((a, [, x]) => a + (Number(x.cantidad) || 0) * (Number(x.precio) || 0), 0);
  const netoDoc = g.tipo_documento === "boleta" ? total : total - iva;
  // El neto del documento se reparte solo entre las líneas marcadas cuyo precio no se escribió a mano (según su costo,
  // o por cantidad si no tiene): al marcar o cambiar una cantidad el precio se recalcula al tiro.
  const repartirEn = (m, todas = false) => {
    if (!(netoDoc > 0)) return m;
    const marc = Object.entries(m).filter(([, x]) => x.on);
    const auto = marc.filter(([, x]) => todas || !x.manual);
    const fijo = marc.filter(([, x]) => !todas && x.manual).reduce((a, [, x]) => a + (Number(x.cantidad) || 0) * (Number(x.precio) || 0), 0);
    const pesoDe = (k, x) => (Number(x.cantidad) || 0) * (Number(lineasV.find((l) => l.k === Number(k))?.costo) || 1);
    const base = auto.reduce((a, [k, x]) => a + pesoDe(k, x), 0) || 1;
    const nuevo = { ...m };
    auto.forEach(([k, x]) => { const c = Number(x.cantidad) || 1; nuevo[k] = { ...x, manual: todas ? false : x.manual, precio: String(Math.max(0, Math.round(((netoDoc - fijo) * pesoDe(k, x) / base) / c))) }; });
    return nuevo;
  };
  const repartir = () => setMat(repartirEn(mat, true));
  const cuadra = marcadas.length > 0 && Math.abs(netoMat - netoDoc) <= Math.max(10, marcadas.length * 2);
  const guardarMaterial = async () => {
    setGuardando(true);
    try {
      const r = await api("/ordenes-compra/factura/manual", { method: "POST", body: {
        venta_id: g.venta_id, gasto_id: inicial.gasto_id || null, proveedor: g.proveedor, documento: g.tipo_documento === "ninguno" ? "" : g.documento,
        tipo_documento: g.tipo_documento === "boleta" ? "boleta" : "factura", fecha: g.fecha, empresa: g.empresa || venta?.empresa || "", total,
        lineas: marcadas.map(([k, x]) => ({ indice: Number(k), cantidad: Number(x.cantidad), precio: Number(x.precio) })),
      } });
      notify(`✓ ${r.numero}: ${marcadas.length} producto(s) de ${venta?.numero} quedan comprados${inicial.gasto_id ? " (el gasto pasó a compra)" : ""}${r.ordenes?.length ? ` · salen de ${r.ordenes.join(", ")}` : ""}`);
      onListo?.();
    } catch (e) { notify(e.message, "danger"); } finally { setGuardando(false); }
  };
  const guardar = async () => {
    if (material) return guardarMaterial();
    setGuardando(true);
    try {
      const r = await conAvisoDuplicado((ok) => api("/ordenes-compra/factura/gasto", { method: "POST", body: {
        tipo: g.tipo, descripcion: g.descripcion, total, iva, tipo_documento: g.tipo_documento === "boleta" ? "boleta" : "factura",
        documento: g.tipo_documento === "ninguno" ? "" : g.documento, proveedor: g.proveedor, fecha: g.fecha,
        empresa: g.empresa || venta?.empresa || "", venta_id: g.venta_id || null, bandeja_id: inicial.bandeja_id || null, confirmar_duplicado: ok,
      } }));
      if (!r) return;
      notify(`✓ Gasto registrado${venta ? ` en ${venta.numero}` : ""}: ${fmt(total)}`);
      onListo?.();
    } catch (e) { notify(e.message, "danger"); } finally { setGuardando(false); }
  };
  return (
    <Modal titulo={inicial.gasto_id ? "// Conectar gasto a productos" : "// Gasto del proyecto"} onClose={onClose} ancho={material ? 760 : 620}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        {material && marcadas.length > 0 && !cuadra && <span className="mini" style={{ color: "var(--danger)" }}>Las líneas suman {fmt(netoMat)} neto y el documento {fmt(netoDoc)}</span>}
        <button className="btn btn-primary" disabled={!(total > 0) || guardando || (g.tipo_documento === "factura" && !g.empresa && !venta?.empresa) || (material && (!cuadra || !g.proveedor.trim()))} onClick={guardar}>{guardando ? "Guardando..." : material ? (inicial.gasto_id ? "Pasar a compra" : "Registrar compra") : "Registrar gasto"}</button></>}>
      {venta && lineasV.length > 0 && !inicial.gasto_id && <label className="material-toggle"><input type="checkbox" checked={material} onChange={(e) => setMaterial(e.target.checked)} /> <strong>Es material de esta venta</strong> <span className="mini">(productos que pidió el cliente: quedan comprados en el cuadro y su precio va al catálogo)</span></label>}
      {inicial.gasto_id && <div className="aviso">El gasto pasa a ser una compra de {venta?.numero}: marca los productos que eran. El gasto desaparece; el monto y el IVA no se duplican.
        {(() => { const gx = inicial.gasto || {}; return <div className="origen-gasto">
          <div><strong>De dónde viene este gasto:</strong> «{gx.descripcion || inicial.descripcion}»</div>
          <div className="mini">{fmt(gx.monto ?? total)} con IVA{Number(gx.iva) > 0 ? ` (IVA ${fmt(gx.iva)} · neto ${fmt(Number(gx.monto) - Number(gx.iva))})` : " · sin IVA"}
            {gx.fecha ? ` · ${String(gx.fecha).slice(0, 10).split("-").reverse().join("-")}` : ""}{gx.comprobante ? ` · ${gx.comprobante}` : ""}{gx.empresa ? ` · ${gx.empresa === "tactics" ? "Tactics" : "Kenott"}` : ""}{gx.origen ? ` · ${gx.origen}` : ""}{gx.creado_por ? ` · registró ${gx.creado_por}` : ""}</div>
          {gx.con_documento === false
            ? <div className="mini" style={{ color: "var(--warn)" }}>✎ Registrado a mano, sin documento adjunto{gx.comprobante ? ` (anotado: ${gx.comprobante})` : ""}</div>
            : <button className="link mini" onClick={() => import("./Visor").then((m) => m.verArchivo(`/ordenes-compra/gastos/${inicial.gasto_id}/documento`, gx.comprobante || "documento")).catch(() => notify("Este gasto no tiene documento adjunto", "danger"))}>📎 Ver documento del gasto</button>}
        </div>; })()}</div>}
      <div className="mini" style={{ marginBottom: 10 }}>Lo que no es material (bencina, flete, pago a pionetas, comisión, otro gasto): se suma a los gastos de la venta y su IVA (si es factura) al crédito de la empresa. Pagos sin boleta (pionetas, ayudantes): elige "Sin documento", no recuperan IVA.</div>
      <div className="fields-row">
        <div className="field"><label htmlFor="gv-tipo">Tipo de gasto</label>
          <select id="gv-tipo" value={g.tipo} onChange={(e) => set({ tipo: e.target.value, ...(e.target.value === "mano_obra" && g.tipo_documento === "factura" ? { tipo_documento: "ninguno" } : {}) })}>{TIPOS_GASTO.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
        <div className="field"><label htmlFor="gv-venta">Venta / proyecto</label>
          <select id="gv-venta" value={g.venta_id} onChange={(e) => set({ venta_id: e.target.value })}>
            <option value="">Gasto general (sin venta)</option>
            {ventas.map((v) => <option key={v.id} value={v.id}>{v.numero} · {v.cliente_nombre}</option>)}
          </select></div>
      </div>
      {!material && <div className="field"><label htmlFor="gv-desc">Descripción</label>
        <input id="gv-desc" value={g.descripcion} placeholder="Ej: bencina viaje a Curicó" onChange={(e) => set({ descripcion: e.target.value })} /></div>}
      <div className="fields-row">
        <div className="field campo-clave"><label htmlFor="gv-total">★ Total pagado (con IVA)</label>
          <input id="gv-total" inputMode="numeric" placeholder="ej. 78.397" value={g.total ? Number(g.total).toLocaleString("es-CL") : ""} disabled={!!inicial.gasto_id} onChange={(e) => set({ total: e.target.value.replace(/\D/g, "") })} />
          {iva > 0 && <div className="mini">IVA {fmt(iva)} · neto {fmt(total - iva)}</div>}</div>
        <div className="field"><label htmlFor="gv-fecha">Fecha</label>
          <input id="gv-fecha" type="date" value={g.fecha} onChange={(e) => set({ fecha: e.target.value })} /></div>
      </div>
      <div className="fields-row">
        <div className="field"><label htmlFor="gv-doc">Documento</label>
          <select id="gv-doc" value={g.tipo_documento} onChange={(e) => set({ tipo_documento: e.target.value })}>
            <option value="factura">Factura</option><option value="boleta">Boleta (sin IVA)</option><option value="ninguno">Sin documento</option>
          </select></div>
        {g.tipo_documento !== "ninguno" && <div className="field"><label htmlFor="gv-num">N° documento</label>
          <input id="gv-num" value={g.documento} onChange={(e) => set({ documento: e.target.value })} /></div>}
        <div className={`field ${material ? "campo-clave" : ""}`}><label htmlFor="gv-prov">{material ? "★ Proveedor" : "Proveedor / dónde"}</label>
          <InputProveedor id="gv-prov" value={g.proveedor} placeholder="Ej: COPEC" lista={provs} mostrarEstado={material} onChange={(v) => set({ proveedor: v })} /></div>
      </div>
      {material && <div className="material-lineas">
        <div className="mini" style={{ margin: "8px 0 4px" }}>Marca los productos que compraste, su cantidad y su precio neto por unidad. El neto del documento ({fmt(netoDoc)}) se reparte solo entre lo marcado; si escribes un precio a mano, el resto se reparte entre las demás. "Repartir el total" vuelve a repartir todo.{!g.proveedor.trim() && <strong style={{ color: "var(--danger)" }}> Falta el proveedor.</strong>}</div>
        {sugeridas.length > 0 && <div className="aviso" style={{ marginBottom: 6 }}>💡 «{descG}» parece: {sugeridas.map((l, k) => <span key={l.k}>{k ? " · " : ""}<strong>{l.descripcion_cliente || l.nombre}</strong>{["comprado", "stock"].includes(l.estado) ? ` (ya comprada${(l.compras || []).find((c) => c.estado === "recibida") ? ` en ${(l.compras || []).find((c) => c.estado === "recibida").numero}` : ""})` : ""}
          {!mat[l.k]?.on && <button className="link mini" onClick={() => setMat(repartirEn({ ...mat, [l.k]: { on: true, cantidad: String(cantDeDesc || l.necesita || l.cantidad), precio: "" } }))}> marcar</button>}</span>)}
          {sugeridas.some((l) => mat[l.k]?.on && ["comprado", "stock"].includes(l.estado)) && <div className="mini" style={{ color: "var(--warn)", marginTop: 4 }}>⚠ Ese producto ya estaba comprado: con este gasto queda comprado de más. Si fue una segunda compra para la bodega, pásalo después a inventario (📦 Pasar a bodega); si es el mismo, revisa que no esté repetido.</div>}
        </div>}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
          <input className="input" style={{ maxWidth: 220 }} placeholder="Buscar producto…" value={buscaMat} onChange={(e) => setBuscaMat(e.target.value)} />
          <button className={`btn btn-sm ${filtroMat === "pendientes" ? "btn-primary" : "btn-ghost"}`} onClick={() => setFiltroMat("pendientes")}>Por comprar y pedidas</button>
          {ordenesMat.map((o) => <button key={o.numero} className={`btn btn-sm ${filtroMat === o.numero ? "btn-primary" : "btn-ghost"}`} title="Solo lo pedido en esta orden" onClick={() => setFiltroMat(o.numero)}>{o.numero} {nombreCorto(o.proveedor, 14)}</button>)}
          <button className={`btn btn-sm ${filtroMat === "todas" ? "btn-primary" : "btn-ghost"}`} title="Incluye lo ya comprado" onClick={() => setFiltroMat("todas")}>Todas</button>
          <span className="mini">{lineasVis.length} de {lineasV.length}</span>
        </div>
        <table className="table-mini"><thead><tr><th></th><th>Producto de {venta?.numero}</th><th>Cant.</th><th>Neto unit.</th><th>Neto</th></tr></thead><tbody>
          {lineasVis.map((l) => { const x = mat[l.k] || {}; const upd = (c) => { const m = { ...mat, [l.k]: { cantidad: String(l.cantidad), precio: "", ...x, ...c } }; setMat("precio" in c ? m : repartirEn(m)); };
            return <tr key={l.k}><td><input type="checkbox" aria-label={`Marcar ${l.nombre}`} checked={!!x.on} onChange={(e) => upd({ on: e.target.checked })} /></td>
              <td className="mini">{l.descripcion_cliente || l.nombre}<div style={{ color: "var(--text3)" }}>pide {l.cantidad} {l.unidad || ""}{ordenesDe(l).length ? ` · pedida en ${ordenesDe(l).map((c) => `${c.numero} ${c.proveedor || ""}`).join(", ")}` : l.estado === "comprado" ? " · ya comprada" : l.estado === "por_comprar" ? " · sin orden" : ""}</div></td>
              <td><input className="qty-input" style={{ width: 60 }} inputMode="decimal" disabled={!x.on} value={x.cantidad ?? l.cantidad} onChange={(e) => upd({ cantidad: e.target.value.replace(",", ".").replace(/[^\d.]/g, "") })} /></td>
              <td><input className="qty-input" style={{ width: 90 }} inputMode="numeric" placeholder="ej. 2.000" disabled={!x.on} value={x.precio ? Number(x.precio).toLocaleString("es-CL") : ""} onChange={(e) => upd({ precio: e.target.value.replace(/\D/g, ""), manual: true })} /></td>
              <td className="mini">{x.on ? fmt((Number(x.cantidad ?? l.cantidad) || 0) * (Number(x.precio) || 0)) : ""}</td></tr>; })}
        </tbody></table>
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}><button className="btn btn-ghost btn-sm" disabled={!marcadas.length || !(netoDoc > 0)} onClick={repartir}>Repartir el total</button>
          <span className="mini">Líneas: {fmt(netoMat)} neto · documento: {fmt(netoDoc)} neto {cuadra ? "✓" : ""}</span></div>
      </div>}
      {g.tipo_documento === "factura" && <EmpresaCompra valor={g.empresa || venta?.empresa || ""} detectada={inicial.bandeja_id ? inicial.empresa || null : null} ventaEmpresa={venta?.empresa || null} conDocumento={!!inicial.bandeja_id} onChange={(empresa) => set({ empresa })} />}
    </Modal>
  );
}

// "↶ Deshacer registro" de una factura de compra: vuelve compras, ventas, precios y gastos a como estaban y deja el
// documento otra vez por procesar en la bandeja. Se busca por la compra (orden_id) o por el documento de la bandeja.
export function DeshacerRegistro({ orden_id, bandeja_id, notify, onHecho, className = "btn btn-ghost", esGerencia = true }) {
  const [reg, setReg] = useState(null);
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [confirma, setConfirma] = useState(false);
  const [enviando, setEnviando] = useState(false);
  useEffect(() => {
    let vivo = true;
    const q = orden_id ? `orden_id=${orden_id}` : `bandeja_id=${bandeja_id}`;
    api(`/ordenes-compra/registros?${q}`).then((r) => vivo && setReg(r && r.id ? r : null)).catch(() => {});
    return () => { vivo = false; };
  }, [orden_id, bandeja_id]);
  if (!reg) return null;
  const hacer = async () => {
    if (!motivo.trim()) return notify("Escribe por qué se deshace (ej. \"repartí mal el pegamento\")", "danger");
    setEnviando(true);
    try {
      await api(`/ordenes-compra/registros/${reg.id}/deshacer`, { method: "POST", body: { motivo, confirmar: confirma } });
      notify("Registro deshecho: el documento quedó otra vez por procesar en Documentos", "success");
      setAbierto(false); setReg(null); onHecho?.();
    } catch (e) { notify(e.message, "danger"); } finally { setEnviando(false); }
  };
  if (!esGerencia) return <button className={className} title="Deshacer el registro lo hace gerencia: se le envía la solicitud" onClick={() => solicitarGerencia({ accion: "deshacer_registro", texto: `Deshacer el registro de la factura ${reg.folio} (${reg.proveedor}).`, orden_id: orden_id || reg.orden_id, datos: { registro_id: reg.id }, referencia: `factura ${reg.folio} · ${reg.proveedor}`, notify, onHecho })}>↶ Solicitar deshacer registro</button>;
  return <>
    <button className={className} title="Deshacer el registro de esta factura para corregirla y registrarla otra vez" onClick={() => setAbierto(true)}>↶ Deshacer registro</button>
    {abierto && <Modal titulo={`Deshacer registro · factura ${reg.folio} · ${reg.proveedor}`} onClose={() => setAbierto(false)} ancho={560}
      footer={<><button className="btn btn-ghost" onClick={() => setAbierto(false)}>Cancelar</button>
        <button className="btn btn-danger" disabled={enviando || reg.bloqueos.length > 0 || (reg.avisos.length > 0 && !confirma)} onClick={hacer}>{enviando ? "Deshaciendo..." : "Deshacer registro"}</button></>}>
      <div className="mini" style={{ marginBottom: 8 }}>Registrada por {reg.creado_por || "—"}{reg.total ? ` · total ${fmt(reg.total)}` : ""}.</div>
      <div style={{ fontSize: 13, marginBottom: 8 }}>Todo vuelve a como estaba antes de esta factura:
        <ul style={{ margin: "4px 0 0 18px" }}>
          {reg.compras.length > 0 && <li>Compras: {reg.compras.join(", ")} (las que creó se anulan; las que recibió quedan pendientes otra vez)</li>}
          {reg.ventas.length > 0 && <li>Ventas: {reg.ventas.join(", ")} (sus líneas vuelven como estaban)</li>}
          {reg.gastos > 0 && <li>{reg.gastos} gasto(s) creados desde la factura se eliminan</li>}
          <li>Los precios que guardó en el catálogo se quitan</li>
          <li>El documento queda en <b>Documentos → Por procesar</b>, para corregirlo y registrarlo otra vez sin volver a subirlo</li>
        </ul>
      </div>
      {reg.bloqueos.map((b, k) => <div key={k} className="aviso" style={{ color: "var(--danger)" }}>{b}</div>)}
      {reg.avisos.length > 0 && <label className="aviso" style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
        <input type="checkbox" checked={confirma} onChange={(e) => setConfirma(e.target.checked)} />
        <span>{reg.avisos.join(" ")} Deshacer igual.</span></label>}
      <div className="field"><label>¿Por qué se deshace?</label>
        <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: el pegamento era para dos ventas" /></div>
    </Modal>}
  </>;
}

// Comercial y Operativo no anulan ni deshacen: lo solicitan a gerencia con un motivo (gerencia aprueba y el sistema lo hace)
export async function solicitarGerencia({ accion, texto, venta_id, orden_id, datos, referencia, notify, onHecho }) {
  const motivo = await pedirTexto(`${texto}\nEsto lo hace gerencia: se le envía la solicitud con tu motivo. Te avisamos en tus pendientes cuando responda.`,
    { titulo: "Solicitar a gerencia", placeholder: "Motivo (obligatorio)", obligatorio: true, boton: "Enviar solicitud" });
  if (!motivo) return;
  try { await api("/solicitudes", { method: "POST", body: { accion, venta_id, orden_id, datos, referencia, motivo } }); notify("⏳ Solicitud enviada a gerencia"); onHecho?.(); }
  catch (e) { notify(e.message, "danger"); }
}

// Aviso "⏳ Solicitud pendiente a gerencia" en una venta o compra (y, para gerencia, aprobar / rechazar ahí mismo)
export function SolicitudesPendientes({ venta_id, orden_id, esGerencia, notify, onCambio }) {
  const [lista, setLista] = useState([]);
  const cargar = useCallback(() => {
    const q = venta_id ? `venta_id=${venta_id}` : `orden_id=${orden_id}`;
    api(`/solicitudes?estado=pendiente&${q}`).then((l) => setLista(Array.isArray(l) ? l : [])).catch(() => {});
  }, [venta_id, orden_id]);
  useEffect(() => { cargar(); }, [cargar]);
  if (!lista.length) return null;
  return <div className="aviso" style={{ borderColor: "var(--warn)" }}>
    {lista.map((s) => <div key={s.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <span>⏳ Solicitud pendiente a gerencia: <b>{s.accion_texto}</b>{s.referencia ? ` (${s.referencia})` : ""} · {s.motivo} · <span className="mini">{s.solicitado_por}</span></span>
      {esGerencia && <ResolverSolicitud s={s} notify={notify} onHecho={() => { cargar(); onCambio?.(); }} />}
    </div>)}
  </div>;
}

export function ResolverSolicitud({ s, notify, onHecho }) {
  const [enviando, setEnviando] = useState(false);
  const resolver = async (aprobar) => {
    let respuesta = "";
    if (aprobar) { if (!(await confirmar(`¿Aprobar "${s.accion_texto}${s.referencia ? ` · ${s.referencia}` : ""}"?\nEl sistema lo ejecuta ahora.\nMotivo de ${s.solicitado_por}: ${s.motivo}`, { titulo: "Aprobar solicitud", boton: "Aprobar y ejecutar" }))) return; }
    else { respuesta = await pedirTexto("¿Por qué se rechaza? Se le avisa a quien pidió.", { titulo: "Rechazar solicitud", obligatorio: true, boton: "Rechazar" }); if (!respuesta) return; }
    setEnviando(true);
    try { await api(`/solicitudes/${s.id}/resolver`, { method: "POST", body: { aprobar, respuesta } }); notify(aprobar ? "✓ Aprobada y ejecutada" : "Solicitud rechazada"); onHecho?.(); }
    catch (e) { notify(e.message, "danger"); } finally { setEnviando(false); }
  };
  return <span style={{ display: "inline-flex", gap: 6 }}>
    <button className="btn btn-success btn-sm" disabled={enviando} onClick={() => resolver(true)}>✓ Aprobar</button>
    <button className="btn btn-ghost btn-sm" disabled={enviando} onClick={() => resolver(false)}>✕ Rechazar</button>
  </span>;
}

// Gasto o compra que podría estar repetido: el servidor responde "DUPLICADO: …"; se pregunta y, si es otro de verdad, se guarda igual
export async function conAvisoDuplicado(enviar) {
  try { return await enviar(false); } catch (e) {
    if (!String(e.message || "").startsWith("DUPLICADO:")) throw e;
    if (!(await confirmar(String(e.message).replace(/^DUPLICADO:\s*/, ""), { titulo: "¿Registro repetido?", boton: "Es otro: guardar igual", peligro: true }))) return null;
    return enviar(true);
  }
}

// Campo proveedor con sugerencias de los ya registrados (por parte del nombre, sin espacios/tildes o por iniciales),
// para no crear el mismo proveedor dos veces. Muestra si es nuevo o ya existe.
let cacheProvs = null;
export function InputProveedor({ value, onChange, lista, id, placeholder, mayus = false, mostrarEstado = true }) {
  const [provs, setProvs] = useState(() => lista?.length ? lista : cacheProvs || []);
  const [ver, setVer] = useState(false);
  useEffect(() => {
    if (lista?.length) { setProvs(lista); return; }
    api("/proveedores").then((r) => { cacheProvs = [...new Set((r || []).map((p) => p.nombre).filter(Boolean))].sort(); setProvs(cacheProvs); }).catch(() => {});
  }, [lista]);
  const sug = buscarProveedores(value, provs);
  const k = claveProveedor(value);
  const exacto = provs.find((n) => n === value);
  const mismo = !exacto && k.length >= 2 ? provs.find((n) => claveProveedor(n) === k) : null;
  return (<>
    <input id={id} value={value || ""} placeholder={placeholder} autoComplete="off"
      onChange={(e) => { onChange(mayus ? e.target.value.toUpperCase() : e.target.value); setVer(true); }} onFocus={() => setVer(true)} onBlur={() => setTimeout(() => setVer(false), 200)} />
    {ver && sug.length > 0 && <div className="sugerencias-prov"><span className="mini muted">¿Es alguno de estos?</span>{sug.map((p) => <button key={p} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(p); setVer(false); }}>{p}</button>)}</div>}
    {mostrarEstado && k.length >= 2 && (exacto ? <div className="mini" style={{ color: "var(--success, #2f855a)" }}>✓ Proveedor ya registrado</div>
      : mismo ? <div className="mini" style={{ color: "var(--warn)" }}>⚠ Ya existe como «{mismo}». <button type="button" className="link mini" onClick={() => onChange(mismo)}>Usar «{mismo}»</button></div>
      : !sug.length && <div className="mini muted">Proveedor nuevo: se creará al guardar.</div>)}
  </>);
}

// Gerencia le pide algo a Comercial (revisar una cotización, evaluar una oportunidad, seguir un pago).
// Comercial lo ve en su Inicio; al hacerlo, a gerencia le llega el aviso.
export async function pedirAComercial({ tipo = "libre", refId = null, referencia = "", sugerencias = [], notify }) {
  const mensaje = await pedirTexto(`¿Qué le pides a Comercial?${referencia ? `\n${referencia}` : ""}`, {
    titulo: "📌 Pedir a Comercial", boton: "Enviar a Comercial", obligatorio: true, sugerencias, placeholder: "ej. revisa el resultado en el portal y márcala",
  });
  if (!mensaje) return false;
  try {
    await api("/encargos", { method: "POST", body: { area: "comercial", tipo, ref_id: refId, referencia, mensaje } });
    notify?.("✓ Enviado a Comercial: lo verá en su Inicio y te avisará cuando lo haga");
    return true;
  } catch (e) { notify?.(e.message, "danger"); return false; }
}

export function BotonComercial({ className = "btn btn-ghost btn-sm", texto = "📌 Pedir a Comercial", ...op }) {
  return <button className={className} title="Enviar una indicación a Comercial (la verá en su Inicio)" onClick={(e) => { e.stopPropagation(); pedirAComercial(op); }}>{texto}</button>;
}

// Recuadro cálido: ícono grande, número y título, qué hacer; muestra pocas filas y "ver N más" para desplegar.
export function PanelCalido({ icono, numero, titulo, frase, tono = "hacer", chips = null, items = [], fila, mostrar = 3, vacio = "✓ Nada por aquí", pie = null, accion = null }) {
  const [todo, setTodo] = useState(false);
  const vis = todo ? items : items.slice(0, mostrar);
  return (
    <div className={`panel calido tono-${tono}`}>
      <div className="calido-cab">
        <span className="calido-ico">{icono}</span>
        <div className="calido-tit">
          <h3>{numero != null && <b>{numero}</b>}{titulo}</h3>
          {frase && <p>{frase}</p>}
          {chips && <div className="calido-chips">{chips}</div>}
        </div>
        {accion}
      </div>
      {!items.length ? <div className="calido-vacio">{vacio}</div> : <div className="calido-lista">{vis.map(fila)}</div>}
      {(items.length > mostrar || pie) && <div className="calido-pie">
        {items.length > mostrar ? <button className="calido-mas" onClick={() => setTodo(!todo)}>{todo ? "▴ ver menos" : `▾ ver ${items.length - mostrar} más`}</button> : <span />}
        {pie}
      </div>}
    </div>
  );
}

// Solo el encabezado cálido (para paneles que ya tienen su propio contenido)
export function CabCalida({ icono, numero, titulo, frase, accion = null, chips = null }) {
  return <div className="calido-cab" style={{ margin: "-16px -16px 2px", borderRadius: "8px 8px 0 0" }}>
    <span className="calido-ico">{icono}</span>
    <div className="calido-tit"><h3>{numero != null && <b>{numero}</b>}{titulo}</h3>{frase && <p>{frase}</p>}{chips && <div className="calido-chips">{chips}</div>}</div>
    {accion}
  </div>;
}

// Botón con menú desplegable (agrupa acciones para no llenar la pantalla de botones).
// opciones: [{ t: "texto", title?, onClick }] (las falsy se ignoran). arriba: el menú se abre hacia arriba (pie de ventanas).
export function BotonMenu({ texto, opciones, primario, arriba = true, title }) {
  const [abierto, setAbierto] = useState(false);
  const ops = (opciones || []).filter(Boolean);
  if (!ops.length) return null;
  return (
    <span className="boton-menu">
      <button type="button" className={`btn ${primario ? "btn-primary" : "btn-ghost"}`} title={title} onClick={() => setAbierto(!abierto)}>{texto} ▾</button>
      {abierto && <>
        <div className="menu-fondo" onClick={() => setAbierto(false)} />
        <div className={`boton-menu-pop ${arriba ? "arriba" : ""}`}>
          {ops.map((o, i) => <button key={i} type="button" title={o.title} onClick={() => { setAbierto(false); o.onClick(); }}>{o.t}</button>)}
        </div>
      </>}
    </span>
  );
}
