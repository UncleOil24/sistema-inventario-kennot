import { useState, useEffect, useCallback } from "react";
import { Modal, Cargando } from "./ui";
import { api, fmt, invalidarProductos } from "./lib";

// Lo último que entró al catálogo, agrupado por de dónde vino (documento de proveedor, cotización nuestra o a mano).
// Se corrige ahí mismo la descripción y el precio, sin buscar producto por producto.
const TIPOS = [["", "Todo"], ["documento", "📄 Documentos de proveedor"], ["cotizacion", "📋 Cotizaciones nuestras"], ["nuevo", "➕ Nuevos a mano"], ["manual", "✍ Precios sin documento"]];
const ICONO = { documento: "📄", cotizacion: "📋", nuevo: "➕", manual: "✍" };

export default function UltimosCargados({ notify, onClose, onEditar, onPrecios, onCambio }) {
  const [dias, setDias] = useState(30);
  const [tipo, setTipo] = useState("");
  const [q, setQ] = useState("");
  const [lista, setLista] = useState(null);
  const [abiertos, setAbiertos] = useState(new Set());

  const cargar = useCallback(async () => {
    try {
      const r = await api(`/productos/ultimos?dias=${dias}`);
      setLista(r);
      setAbiertos((a) => (a.size ? a : new Set(r.slice(0, 2).map((g) => g.clave))));
    } catch (e) { notify(e.message, "danger"); }
  }, [dias, notify]);
  useEffect(() => { setLista(null); cargar(); }, [cargar]);

  const cambio = () => { invalidarProductos(); onCambio?.(); cargar(); };
  const guardarNombre = async (it, nombre) => {
    nombre = nombre.trim().toUpperCase();
    if (!nombre || nombre === it.nombre) return;
    try { await api(`/productos/${it.producto_id}`, { method: "PUT", body: { nombre, motivo: "Corregido desde Últimos cargados" } }); notify(`✓ N° ${it.codigo}: descripción corregida`); cambio(); }
    catch (e) { notify(e.message, "danger"); }
  };
  const guardarPrecio = async (it, valor) => {
    const precio = Math.round(Number(String(valor).replace(/[^\d]/g, "")));
    if (!precio || precio === Math.round(it.precio)) return;
    try { await api(`/productos/precios/${it.precio_id}`, { method: "PUT", body: { precio } }); notify(`✓ N° ${it.codigo}: precio ${it.proveedor} ${fmt(it.precio)} → ${fmt(precio)}`); cambio(); }
    catch (e) { notify(e.message, "danger"); }
  };
  const abrir = async (it, que) => {
    try { const p = await api(`/productos/${it.producto_id}`); que === "precios" ? onPrecios(p) : onEditar(p); } catch (e) { notify(e.message, "danger"); }
  };
  const alternar = (c) => setAbiertos((a) => { const n = new Set(a); n.has(c) ? n.delete(c) : n.add(c); return n; });

  const palabras = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const calza = (t) => palabras.every((w) => t.toLowerCase().includes(w));
  const grupos = (lista || []).filter((g) => !tipo || g.tipo === tipo)
    .map((g) => (palabras.length && !calza(`${g.titulo} ${g.detalle} ${g.usuario || ""}`) ? { ...g, items: g.items.filter((i) => calza(`${i.codigo} ${i.nombre} ${i.proveedor || ""} ${i.descripcion_proveedor || ""}`)) } : g))
    .filter((g) => g.items.length);

  return (
    <Modal titulo="// Últimos cargados al catálogo" onClose={onClose} ancho={1200}
      footer={<button className="btn btn-ghost" onClick={onClose}>Cerrar</button>}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10, alignItems: "center" }}>
        <input className="search-input" style={{ flex: "1 1 260px" }} placeholder="Buscar producto, proveedor, N° de documento o cotización…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="filter-select" value={dias} onChange={(e) => setDias(Number(e.target.value))}>
          {[[3, "Últimos 3 días"], [7, "Última semana"], [30, "Último mes"], [90, "Últimos 3 meses"]].map(([d, t]) => <option key={d} value={d}>{t}</option>)}
        </select>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        {TIPOS.map(([k, t]) => <button key={k} className={`chip ${tipo === k ? "activo" : ""}`} onClick={() => setTipo(k)}>{t}{lista && k ? ` (${lista.filter((g) => g.tipo === k).length})` : ""}</button>)}
      </div>
      <div className="mini" style={{ marginBottom: 10 }}>Corrige la descripción o el precio escribiendo encima: se guarda al salir del campo o con Enter. El precio corregido reemplaza al mal cargado (no agrega otro).</div>
      {!lista ? <Cargando /> : !grupos.length ? <div className="cot-empty">// nada cargado en este período</div> : grupos.map((g) => (
        <div key={g.clave} className="ult-grupo">
          <button className="ult-cab" onClick={() => alternar(g.clave)}>
            <span>{abiertos.has(g.clave) ? "▾" : "▸"} {ICONO[g.tipo]} <b>{g.titulo}</b>{g.detalle ? <span className="mini"> · {g.detalle}</span> : null}</span>
            <span className="mini">{g.items.length} producto(s) · {new Date(g.fecha).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{g.usuario ? ` · ${g.usuario}` : ""}</span>
          </button>
          {abiertos.has(g.clave) && (
            <table className="table table-compacta" style={{ width: "100%" }}>
              <thead><tr><th style={{ width: 60 }}>N°</th><th>Descripción (catálogo)</th><th style={{ width: 80 }}>Unidad</th><th>Como venía</th><th style={{ width: 130 }}>Precio cargado</th><th style={{ width: 100 }}>Vigente</th><th style={{ width: 150 }}></th></tr></thead>
              <tbody>
                {g.items.map((it) => (
                  <tr key={`${it.producto_id}-${it.precio_id || ""}`} style={{ opacity: it.activo && !it.descartado ? 1 : 0.5 }}>
                    <td className="mini">{it.codigo}{it.nuevo && <div className="estado estado-info" style={{ marginTop: 2 }}>nuevo</div>}</td>
                    <td><input key={it.nombre} className="ult-input" defaultValue={it.nombre} title={it.nombre}
                      onBlur={(e) => guardarNombre(it, e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.target.blur()} />
                      <div className="mini">{it.categoria}{!it.activo ? " · desactivado" : ""}{it.descartado ? " · precio descartado" : ""}</div></td>
                    <td className="mini">{it.unidad}</td>
                    <td className="mini" style={{ maxWidth: 260, wordBreak: "break-word" }}>{it.descripcion_proveedor || "—"}{it.marca ? ` · ${it.marca}` : ""}</td>
                    <td>{it.precio_id ? <>
                      <input key={it.precio} className="ult-input ult-precio" defaultValue={Math.round(it.precio)} inputMode="numeric"
                        onBlur={(e) => guardarPrecio(it, e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.target.blur()} />
                      <div className="mini">{it.proveedor}</div></> : <span className="mini">sin precio</span>}</td>
                    <td className="mini">{it.precio_vigente > 0 ? fmt(it.precio_vigente) : "—"}{it.proveedor_vigente ? <div>{it.proveedor_vigente}</div> : null}</td>
                    <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => abrir(it, "precios")}>Precios</button>
                      <button className="btn btn-ghost btn-sm" style={{ marginLeft: 4 }} onClick={() => abrir(it, "editar")}>Editar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </Modal>
  );
}
