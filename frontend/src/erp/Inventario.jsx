import { useState, useEffect, useCallback } from "react";
import { api, fmt, useProductos } from "./lib";
import { Modal, SelectorProducto } from "./ui";

// 📦 Inventario = bodega de MATERIALES: lo comprado sin venta para usar después (no es la bodega de documentos, 📥 Documentos).
// Entra al registrar una factura con la línea "→ Inventario"; sale con "OK stock" en el cuadro de compra de una venta,
// y ahí su costo promedio pasa a costo de esa venta. Gerencia puede ajustar (stock inicial, conteo, merma).
export default function Inventario({ notify, esGerencia }) {
  const [lista, setLista] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [busca, setBusca] = useState("");
  const [verMov, setVerMov] = useState(null);
  const [ajuste, setAjuste] = useState(null);
  const [resumen, setResumen] = useState(null);
  const [cat, setCat] = useState("");
  const [soloStock, setSoloStock] = useState(true);
  const cargar = useCallback(async () => {
    setCargando(true);
    try { const [l, r] = await Promise.all([api("/inventario"), api("/inventario/resumen").catch(() => null)]); setLista(l); setResumen(r); }
    catch (e) { notify(e.message, "danger"); } finally { setCargando(false); }
  }, [notify]);
  useEffect(() => { cargar(); }, [cargar]);
  const q = busca.trim().toUpperCase();
  const vis = lista.filter((x) => (!q || `${x.codigo} ${x.nombre} ${x.origen || ""}`.toUpperCase().includes(q)) && (!cat || x.categoria === cat) && (!soloStock || x.stock > 0));
  const categorias = [...new Set(lista.filter((x) => x.stock > 0).map((x) => x.categoria).filter(Boolean))].sort();
  const conStock = lista.filter((x) => x.stock > 0);
  const valor = conStock.reduce((a, x) => a + x.valor, 0);
  return (
    <>
      <div className="aviso" style={{ marginBottom: 12 }}>
        <strong>📦 Inventario (bodega de materiales)</strong> — material comprado sin venta, para usar después. No confundir con <strong>📥 Documentos</strong> (la bandeja de archivos).
        Entra al registrar una factura con la línea <strong>"→ Inventario"</strong> o al pasar a bodega lo que llegó de más; sale con <strong>"Usar de bodega"</strong> en el cuadro de compra de una venta, y su costo pasa a esa venta. Mientras está guardado no es gasto: es plata invertida en material.
      </div>
      <div className="stats">
        {esGerencia && <div className="stat-card"><div className="stat-label">Invertido en bodega (neto)</div><div className="stat-value" style={{ color: "var(--accent)" }}>{fmt(valor)}</div><div className="mini">plata guardada en material</div></div>}
        <div className="stat-card"><div className="stat-label">Productos con stock</div><div className="stat-value">{conStock.length}</div>{resumen?.quietos > 0 && <div className="mini" style={{ color: "var(--warn)" }}>{resumen.quietos} sin moverse hace 90+ días</div>}</div>
        {esGerencia && resumen && <div className="stat-card"><div className="stat-label">Entró este mes</div><div className="stat-value">{fmt(resumen.entro)}</div><div className="mini">sobrantes y compras para bodega</div></div>}
        {esGerencia && resumen && <div className="stat-card"><div className="stat-label">Salió este mes</div><div className="stat-value">{fmt(resumen.salio)}</div><div className="mini">usado en ventas (su costo pasó a cada venta){resumen.ajuste ? ` · ajustes ${fmt(resumen.ajuste)}` : ""}</div></div>}
      </div>
      <div className="toolbar">
        <div className="search-wrap"><span className="search-icon">⌕</span><input className="search-input" placeholder="Buscar producto, V-… o C-…" value={busca} onChange={(e) => setBusca(e.target.value)} />
          {busca && <button type="button" className="search-clear" title="Borrar búsqueda" onClick={() => setBusca("")}>✕</button>}</div>
        <select className="input" style={{ maxWidth: 220 }} value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas las categorías</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select>
        <label className="mini" style={{ display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" checked={soloStock} onChange={(e) => setSoloStock(e.target.checked)} /> Solo con stock</label>
        {esGerencia && <button className="btn btn-ghost" onClick={() => setAjuste({})} title="Stock inicial, conteo físico, merma o pérdida">± Ajustar inventario</button>}
      </div>
      <div className="table-wrap">
        <table className="table table-compacta">
          <thead><tr><th>N°</th><th className="col-desc">Producto</th><th>Stock</th><th>Entró</th><th>Salió</th>{esGerencia && <><th>Costo prom.</th><th>Valor</th></>}<th>De dónde viene</th><th>Guardado</th><th></th></tr></thead>
          <tbody>
            {cargando ? <tr className="empty-row"><td colSpan={10}><span className="spinner"></span>Cargando...</td></tr>
              : !vis.length ? <tr className="empty-row"><td colSpan={10}>// el inventario está vacío: al registrar una factura, elige "→ Inventario" en las líneas que quedan en bodega</td></tr>
              : vis.map((x) => (
                <tr key={x.id} className={x.stock > 0 ? "" : "fila-anulada"}>
                  <td className="mini">{x.codigo}</td>
                  <td>{x.nombre}<div className="mini">{x.categoria}</div></td>
                  <td><strong>{x.stock}</strong> <span className="mini">{x.unidad}</span></td>
                  <td className="mini">{x.entradas}</td><td className="mini">{x.salidas}</td>
                  {esGerencia && <><td className="price-cell">{fmt(x.costo_prom)}</td><td className="price-cell">{fmt(x.valor)}</td></>}
                  <td className="mini">{x.origen || "—"}</td>
                  <td className="mini" style={{ color: x.dias >= 90 ? "var(--warn)" : undefined }} title={`Último movimiento: ${String(x.ultimo || "").slice(0, 10).split("-").reverse().join("-")}`}>{x.dias == null ? "—" : x.dias === 0 ? "hoy" : `hace ${x.dias} día(s)`}</td>
                  <td><div className="actions">
                    <button className="btn btn-ghost btn-sm" onClick={() => setVerMov(x)}>Movimientos</button>
                    {esGerencia && <button className="btn btn-ghost btn-sm" onClick={() => setAjuste({ producto: x })}>± Ajustar</button>}
                  </div></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {verMov && <Movimientos p={verMov} esGerencia={esGerencia} notify={notify} onClose={() => setVerMov(null)} />}
      {ajuste && <Ajuste inicial={ajuste} notify={notify} onClose={() => setAjuste(null)} onListo={() => { setAjuste(null); cargar(); }} />}
    </>
  );
}

function Movimientos({ p, esGerencia, notify, onClose }) {
  const [mov, setMov] = useState(null);
  useEffect(() => { api(`/inventario/${p.id}/movimientos`).then(setMov).catch((e) => notify(e.message, "danger")); }, [p.id, notify]);
  return (
    <Modal titulo={`Movimientos · N° ${p.codigo} ${p.nombre}`} onClose={onClose} ancho={760} footer={<button className="btn btn-primary" onClick={onClose}>Cerrar</button>}>
      {!mov ? <div><span className="spinner"></span>Cargando…</div> : (
        <div className="table-wrap"><table className="table table-compacta">
          <thead><tr><th>Fecha</th><th>Movimiento</th><th>Cantidad</th>{esGerencia && <th>Costo c/u</th>}<th>Detalle</th></tr></thead>
          <tbody>{mov.map((m, k) => <tr key={k}><td className="mini">{String(m.fecha).slice(0, 10).split("-").reverse().join("-")}</td>
            <td><span className={`estado estado-${m.tipo === "salida" || m.tipo === "ajuste −" ? "warn" : "ok"}`}>{m.tipo}</span></td>
            <td>{m.tipo === "salida" || m.tipo === "ajuste −" ? "−" : "+"}{m.cantidad}</td>{esGerencia && <td className="price-cell">{fmt(m.costo_unit)}</td>}<td className="mini">{m.detalle}</td></tr>)}</tbody>
        </table></div>
      )}
    </Modal>
  );
}

function Ajuste({ inicial, notify, onClose, onListo }) {
  const productos = useProductos();
  const [f, setF] = useState({ producto: inicial.producto ? { id: inicial.producto.id, codigo: inicial.producto.codigo, nombre: inicial.producto.nombre } : null, cantidad: "", costo_unit: inicial.producto?.costo_prom || "", motivo: "" });
  const guardar = async () => {
    try {
      await api("/inventario/ajuste", { method: "POST", body: { producto_id: f.producto?.id, cantidad: Number(String(f.cantidad).replace(",", ".")), costo_unit: Number(f.costo_unit) || null, motivo: f.motivo } });
      notify("✓ Inventario ajustado"); onListo();
    } catch (e) { notify(e.message, "danger"); }
  };
  return (
    <Modal titulo="± Ajustar inventario (bodega de materiales)" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={!f.producto || !Number(f.cantidad) || !f.motivo.trim()} onClick={guardar}>Guardar ajuste</button></>}>
      <div className="field"><label>Producto</label><SelectorProducto valor={f.producto} productos={productos} onChange={(p) => setF({ ...f, producto: p })} /></div>
      <div className="fields-row">
        <div className="field"><label>Cantidad (+ entra · − sale)</label><input value={f.cantidad} placeholder="Ej.: 10 o -2" onChange={(e) => setF({ ...f, cantidad: e.target.value })} /></div>
        <div className="field"><label>Costo neto c/u (si entra)</label><input type="number" value={f.costo_unit} onChange={(e) => setF({ ...f, costo_unit: e.target.value })} /></div>
      </div>
      <div className="field"><label>Motivo</label><input value={f.motivo} placeholder="Stock inicial, conteo físico, merma, pérdida…" onChange={(e) => setF({ ...f, motivo: e.target.value })} /></div>
      <div className="mini">Un ajuste no crea compra ni gasto: solo corrige lo que hay en la bodega de materiales. Para material comprado con factura, regístralo con la factura ("→ Inventario").</div>
    </Modal>
  );
}
