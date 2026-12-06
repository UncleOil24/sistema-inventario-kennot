// Gerencia · precios por revisar, todos en una lista: alzas, bajas fuertes, precios dudosos, primeros precios y
// productos nuevos que entran por facturas. Se marcan varios de una vez, cada uno despliega su historial para
// "Usar" el precio que sirve, y los complejos quedan en "Pendiente" (con nota) hasta revisarlos con tiempo.
import { Fragment, useState, useEffect, useCallback } from "react";
import { api, fmt, fecha } from "./lib";
import { Modal, Cargando, confirmar, pedirTexto } from "./ui";

const TIPOS = ["Todos", "Alza", "Baja fuerte", "Precio dudoso", "Precio nuevo", "Producto nuevo", "Pendientes"];

function Historial({ item, notify, onUsado }) {
  const [h, setH] = useState(null);
  useEffect(() => { api(`/productos/${item.producto_id}/precios`).then(setH).catch((e) => notify(e.message, "danger")); }, [item.producto_id, notify]);
  const usar = async (pr) => {
    const vig = Number(item.vigente) || 0;
    if (vig > 0 && Number(pr.precio) > vig && !(await confirmar(`Vas a fijar ${fmt(pr.precio)} de ${pr.proveedor}, más alto que el vigente (${fmt(vig)}).\nSe actualiza el catálogo y las cotizaciones nuevas usarán este costo.`, { titulo: "Usar precio más alto", boton: "Usar este precio" }))) return;
    try { await api(`/productos/${item.producto_id}/confirmar`, { method: "POST", body: { precio_id: pr.id } }); notify(`✓ ${item.nombre}: queda ${fmt(pr.precio)} (${pr.proveedor}), confirmado`); onUsado(); }
    catch (e) { notify(e.message, "danger"); }
  };
  if (!h) return <div className="mini"><span className="spinner"></span>Cargando historial…</div>;
  const precios = (h.precios || []).filter((p) => !p.descartado);
  if (!precios.length) return <div className="mini">Sin precios registrados.</div>;
  return <table className="table table-compacta rp-hist">
    <thead><tr><th>Fecha</th><th>Proveedor</th><th>Neto unit.</th><th>Documento</th><th>Descripción proveedor</th><th>Calce</th><th></th></tr></thead>
    <tbody>{precios.map((pr) => <tr key={pr.id}>
      <td className="mini">{fecha(pr.fecha)}</td><td className="mini">{pr.proveedor}</td><td className="price-cell">{fmt(pr.precio)}</td>
      <td className="mini">{pr.documento || "—"}</td><td className="mini">{pr.descripcion_proveedor || ""}{pr.marca ? ` · ${pr.marca}` : ""}</td><td className="mini">{pr.calce || ""}</td>
      <td><button className="btn btn-ghost btn-sm" title="Fijar este precio como vigente y confirmarlo (sale de la lista)" onClick={() => usar(pr)}>Usar</button></td>
    </tr>)}</tbody>
  </table>;
}

// Catálogo: productos con aviso (por revisar), sin precio o con precio de más de 6 meses, para ir trabajándolos con tiempo
const CATALOGO = { aviso: ["Catálogo: con aviso", "Productos marcados «por revisar» en el catálogo (precio más caro o más barato, dudoso, pendiente…). Al marcarlos revisados se quita el aviso."],
  sin_precio: ["Sin precio", "Productos del catálogo sin precio de compra: con ▸ Historial eliges un precio si ya hay alguno cargado; si no, se cotizan."],
  antiguo: ["Precio de +6 meses", "Productos con precio de compra antiguo: conviene volver a cotizarlos."] };
function ListaCatalogo({ tipo, notify, onCambio }) {
  const [lista, setLista] = useState(null);
  const [busca, setBusca] = useState("");
  const [sel, setSel] = useState(new Set());
  const [abierto, setAbierto] = useState(null);
  const cargar = useCallback(() => { setLista(null); api(`/productos?revision=${tipo}&sort=nombre&limite=2000`).then(setLista).catch((e) => notify(e.message, "danger")); }, [tipo, notify]);
  useEffect(() => { cargar(); setSel(new Set()); }, [cargar]);
  if (!lista) return <Cargando />;
  const q = busca.trim().toUpperCase();
  const vis = (q ? lista.filter((p) => `${p.nombre} ${p.codigo} ${p.proveedor || ""}`.toUpperCase().includes(q)) : lista).slice(0, 300);
  const marcar = async () => {
    try { const r = await api("/productos/revisar-precios", { method: "POST", body: { ids: [...sel], nota: "Aviso del catálogo revisado" } }); notify(`✓ ${r.revisados} producto(s) revisado(s)`); setSel(new Set()); cargar(); onCambio(); }
    catch (e) { notify(e.message, "danger"); }
  };
  return <>
    <div className="mini" style={{ marginBottom: 6 }}>{CATALOGO[tipo][1]}</div>
    <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
      <input className="search-input" style={{ maxWidth: 320 }} placeholder="🔍 Buscar producto, N° o proveedor" value={busca} onChange={(e) => setBusca(e.target.value)} />
      <span className="mini">{lista.length} producto(s){vis.length < (q ? lista.filter((p) => `${p.nombre} ${p.codigo}`.toUpperCase().includes(q)).length : lista.length) ? ` · se muestran ${vis.length}` : ""}</span>
      {tipo === "aviso" && <button className="btn btn-primary btn-sm" style={{ marginLeft: "auto" }} disabled={!sel.size} onClick={marcar}>✓ Marcar revisados ({sel.size})</button>}
    </div>
    {vis.length === 0 ? <div className="tarea-vacia">✓ Nada aquí.</div> : <div className="table-wrap"><table className="table table-compacta">
      <thead><tr>{tipo === "aviso" && <th style={{ width: 28 }}><input type="checkbox" checked={vis.length > 0 && vis.every((p) => sel.has(p.id))} onChange={() => setSel(vis.every((p) => sel.has(p.id)) ? new Set() : new Set(vis.map((p) => p.id)))} /></th>}
        <th>Producto</th><th style={{ textAlign: "right" }}>Precio compra</th><th>Proveedor · fecha</th>{tipo === "aviso" && <th>Aviso</th>}<th></th></tr></thead>
      <tbody>{vis.map((p) => <Fragment key={p.id}>
        <tr>{tipo === "aviso" && <td><input type="checkbox" checked={sel.has(p.id)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })} /></td>}
          <td><b>{p.nombre}</b><div className="mini">N° {p.codigo ?? "—"} · {p.unidad || ""} · {p.categoria || ""}</div></td>
          <td className="price-cell">{Number(p.precio_compra) > 0 ? fmt(p.precio_compra) : "—"}</td>
          <td className="mini">{p.proveedor || "—"}{p.fecha_precio ? ` · ${fecha(p.fecha_precio)}` : ""}</td>
          {tipo === "aviso" && <td className="mini" style={{ maxWidth: 320 }}>{String(p.revisar || "").split(" | ")[0]}</td>}
          <td><button className="btn btn-ghost btn-sm" onClick={() => setAbierto(abierto === p.id ? null : p.id)}>{abierto === p.id ? "▾ Historial" : "▸ Historial"}</button></td>
        </tr>
        {abierto === p.id && <tr><td></td><td colSpan={5}><Historial item={{ producto_id: p.id, nombre: p.nombre, vigente: p.precio_compra }} notify={notify} onUsado={() => { setAbierto(null); cargar(); onCambio(); }} /></td></tr>}
      </Fragment>)}</tbody>
    </table></div>}
  </>;
}

export default function RevisionPrecios({ notify, onClose, inicial = "cola", catalogo }) {
  const [vista, setVista] = useState(inicial);
  const [d, setD] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [abierto, setAbierto] = useState(null);
  const [tipo, setTipo] = useState("Todos");
  const [cambios, setCambios] = useState(0);
  const cargar = useCallback(async () => {
    try { setD(await api("/productos/precios-por-revisar")); } catch (e) { notify(e.message, "danger"); }
  }, [notify]);
  useEffect(() => { cargar(); }, [cargar]);
  const listo = () => { setCambios((n) => n + 1); setSel(new Set()); cargar(); };

  if (!d) return <Modal titulo="// Precios por revisar" onClose={onClose} ancho={1100}><Cargando /></Modal>;
  const lista = d.items.filter((x) => (tipo === "Todos" ? true : tipo === "Pendientes" ? x.pendiente : x.tipo === tipo && !x.pendiente));
  const marcables = lista.filter((x) => !x.pendiente);
  const alternar = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const todos = marcables.length > 0 && marcables.every((x) => sel.has(x.producto_id));
  const revisar = async () => {
    try { const r = await api("/productos/revisar-precios", { method: "POST", body: { ids: [...sel] } }); notify(`✓ ${r.revisados} precio(s) revisado(s)${r.omitidos_pendientes ? ` · ${r.omitidos_pendientes} en pendiente no se marcaron` : ""}`); listo(); }
    catch (e) { notify(e.message, "danger"); }
  };
  const pendiente = async (x) => {
    if (x.pendiente) {
      if (!(await confirmar(`¿Sacar «${x.nombre}» de pendiente?\nNota: ${x.pendiente.nota}`, { titulo: "Quitar pendiente", boton: "Quitar pendiente" }))) return;
      try { await api(`/productos/${x.producto_id}/precio-pendiente`, { method: "POST", body: { quitar: true } }); notify("Ya no está en pendiente"); listo(); } catch (e) { notify(e.message, "danger"); }
      return;
    }
    const nota = await pedirTexto(`¿Qué hay que revisar de «${x.nombre}»? Queda guardado en Pendientes hasta que lo resuelvas.`, { titulo: "Dejar pendiente", placeholder: "Ej.: preguntar a CYC si el precio es por caja", obligatorio: true, boton: "Dejar pendiente" });
    if (!nota) return;
    try { await api(`/productos/${x.producto_id}/precio-pendiente`, { method: "POST", body: { nota } }); notify("⏸ Guardado en Pendientes"); listo(); } catch (e) { notify(e.message, "danger"); }
  };
  const cuenta = (t) => (t === "Todos" ? d.items.length : t === "Pendientes" ? d.pendientes : d.items.filter((x) => x.tipo === t && !x.pendiente).length);

  return (
    <Modal titulo="// Precios por revisar" onClose={() => { if (cambios) window.dispatchEvent(new Event("inicio-recargar")); onClose(); }} ancho={1100}
      footer={<>
        {vista === "cola" && <><span className="mini" style={{ marginRight: "auto" }}>{sel.size} marcado(s)</span>
        <button className="btn btn-primary" disabled={!sel.size} onClick={revisar}>✓ Marcar revisados ({sel.size})</button></>}
        <button className="btn btn-ghost" onClick={() => { if (cambios) window.dispatchEvent(new Event("inicio-recargar")); onClose(); }}>Cerrar</button>
      </>}>
      <div className="chips rp-vistas" style={{ marginBottom: 10 }}>
        <button className={`chip ${vista === "cola" ? "activo" : ""}`} onClick={() => setVista("cola")}>📥 Precios cargados<span className="filtro-n">{d.total}</span></button>
        {Object.entries(CATALOGO).map(([k, [t]]) => <button key={k} className={`chip ${vista === k ? "activo" : ""}`} onClick={() => setVista(k)}>{t}{catalogo && <span className="filtro-n">{k === "aviso" ? catalogo.con_aviso : k === "sin_precio" ? catalogo.sin_precio : catalogo.antiguos}</span>}</button>)}
      </div>
      {vista !== "cola" ? <ListaCatalogo tipo={vista} notify={notify} onCambio={() => { setCambios((n) => n + 1); cargar(); }} /> : <>
      <div className="mini" style={{ marginBottom: 6 }}>Cada precio que entra por factura queda aquí hasta que lo revises. Marca los que están bien y apreta «Marcar revisados»; con <b>▸ Historial</b> eliges el precio que sirve (<b>Usar</b>); los complejos déjalos en <b>⏸ Pendiente</b> con una nota.</div>
      <div className="chips" style={{ marginBottom: 8 }}>{TIPOS.filter((t) => cuenta(t) > 0 || t === "Todos").map((t) => <button key={t} className={`chip ${tipo === t ? "activo" : ""}`} onClick={() => { setTipo(t); setSel(new Set()); }}>{t}<span className="filtro-n">{cuenta(t)}</span></button>)}</div>
      {lista.length === 0 ? <div className="tarea-vacia">✓ Nada por revisar aquí.</div> : <div className="table-wrap"><table className="table table-compacta">
        <thead><tr>
          <th style={{ width: 28 }}><input type="checkbox" checked={todos} onChange={() => setSel(todos ? new Set() : new Set(marcables.map((x) => x.producto_id)))} title="Marcar todos los de la lista" /></th>
          <th>Producto</th><th>Qué pasó</th><th style={{ textAlign: "right" }}>Antes</th><th style={{ textAlign: "right" }}>Ahora</th><th style={{ textAlign: "right" }}>Vigente</th><th>Fecha</th><th></th></tr></thead>
        <tbody>{lista.map((x) => <Fragment key={x.producto_id}>
          <tr className={x.pendiente ? "rp-pendiente" : ""}>
            <td>{!x.pendiente && <input type="checkbox" checked={sel.has(x.producto_id)} onChange={() => alternar(x.producto_id)} />}</td>
            <td><b>{x.nombre}</b><div className="mini">N° {x.codigo ?? "—"} · {x.unidad || ""}{x.avisos > 1 ? ` · ${x.avisos} avisos` : ""}</div>
              {x.pendiente && <div className="mini" style={{ color: "var(--warn)" }}>⏸ Pendiente: {x.pendiente.nota} · {x.pendiente.por || ""}</div>}</td>
            <td className="mini"><span className={`rp-tipo ${x.campo}`}>{x.tipo}{x.pct != null ? ` ${x.pct > 0 ? "+" : ""}${x.pct}%` : ""}</span><div>{x.motivo}</div></td>
            <td className="price-cell">{x.antes ? fmt(x.antes) : "—"}</td><td className="price-cell">{fmt(x.despues)}</td>
            <td className="price-cell">{fmt(x.vigente)}<div className="mini">{x.proveedor_vigente || ""}</div></td>
            <td className="mini">{fecha(x.fecha)}</td>
            <td><div className="tarea-acciones" style={{ flexWrap: "nowrap" }}>
              <button className="btn btn-ghost btn-sm" onClick={() => setAbierto(abierto === x.producto_id ? null : x.producto_id)}>{abierto === x.producto_id ? "▾ Historial" : "▸ Historial"}</button>
              <button className="btn btn-ghost btn-sm" title={x.pendiente ? "Sacar de pendiente" : "Dejar para revisar con tiempo (queda guardado)"} onClick={() => pendiente(x)}>{x.pendiente ? "▶ Quitar pendiente" : "⏸ Pendiente"}</button>
            </div></td>
          </tr>
          {abierto === x.producto_id && <tr><td></td><td colSpan={7}><Historial item={x} notify={notify} onUsado={() => { setAbierto(null); listo(); }} /></td></tr>}
        </Fragment>)}</tbody>
      </table></div>}
      </>}
    </Modal>
  );
}
