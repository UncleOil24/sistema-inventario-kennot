import { useState, useEffect, useCallback } from "react";
import { Modal, confirmar, conAvisoDuplicado } from "./ui";
import { verArchivo } from "./Visor";
import { api, fmt, fecha, hoyISO, TIPOS_GASTO } from "./lib";
import FacturaCompra from "./FacturaCompra";

const mesActual = () => hoyISO().slice(0, 7);

export default function Gastos({ notify }) {
  const [mes, setMes] = useState(mesActual());
  const [gastos, setGastos] = useState([]);
  const [ventas, setVentas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [materiales, setMateriales] = useState(null); // gasto que en realidad es compra de materiales (o "nuevo")
  const [resumen, setResumen] = useState(null);
  const [clase, setClase] = useState(""); // "" todos · venta · general

  const cargar = useCallback(async () => {
    setLoading(true);
    try { const [g, r] = await Promise.all([api(`/gastos?mes=${mes}`), api(`/gastos/resumen?mes=${mes}`).catch(() => null)]); setGastos(g); setResumen(r); } catch (e) { notify(e.message, "danger"); }
    finally { setLoading(false); }
  }, [mes, notify]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { api("/ventas?estado=emitida").then(setVentas).catch(() => {}); }, []);

  const guardar = async () => {
    try {
      const body = { ...form, monto: Number(form.monto), venta_id: form.venta_id || null, iva: Number(form.iva) || null };
      if (form.id) await api(`/gastos/${form.id}`, { method: "PUT", body });
      else if (!(await conAvisoDuplicado((ok) => api("/gastos", { method: "POST", body: { ...body, confirmar_duplicado: ok } })))) return;
      notify("✓ Gasto guardado");
      setForm(null);
      cargar();
    } catch (e) { notify(e.message, "danger"); }
  };
  const eliminar = async (g) => {
    if (!(await confirmar("¿Eliminar este gasto?", { titulo: "Eliminar gasto", boton: "Eliminar", peligro: true }))) return;
    try { await api(`/gastos/${g.id}`, { method: "DELETE" }); notify("Gasto eliminado", "danger"); cargar(); }
    catch (e) { notify(e.message, "danger"); }
  };

  const total = gastos.reduce((s, g) => s + Number(g.monto), 0);
  const porTipo = Object.keys(TIPOS_GASTO).map((t) => [t, gastos.filter((g) => g.tipo === t).reduce((s, g) => s + Number(g.monto), 0)]);
  const asociados = gastos.filter((g) => g.venta_id).reduce((s, g) => s + Number(g.monto), 0);

  return (
    <>
      {/* Resumen del mes: tres cosas distintas — gastos de ventas, gastos generales y compras al inventario (que aún no son gasto) */}
      <div className="stats">
        <div className="stat-card"><div className="stat-label">Gastos de ventas</div><div className="stat-value" style={{ fontSize: 18 }}>{fmt(resumen?.de_venta.monto ?? asociados)}</div><div className="mini">bajan la utilidad de cada venta · IVA {fmt(resumen?.de_venta.iva || 0)}</div></div>
        <div className="stat-card"><div className="stat-label">Gastos generales</div><div className="stat-value" style={{ fontSize: 18 }}>{fmt(resumen?.generales.monto ?? total - asociados)}</div><div className="mini">bajan el resultado del mes · IVA {fmt(resumen?.generales.iva || 0)}</div></div>
        <div className="stat-card"><div className="stat-label">📦 Compras al inventario</div><div className="stat-value" style={{ fontSize: 18 }}>{fmt(resumen?.inventario.compras || 0)}</div>
          <div className="mini">no son gasto todavía · usado en ventas {fmt(resumen?.inventario.usado || 0)} · en bodega {fmt(resumen?.inventario.valor_bodega || 0)}</div></div>
        <div className="stat-card"><div className="stat-label">IVA crédito (gastos + inventario)</div><div className="stat-value accent" style={{ fontSize: 18 }}>{fmt(resumen?.iva_credito || 0)}</div><div className="mini">{porTipo.filter(([, v]) => v).map(([t, v]) => `${TIPOS_GASTO[t]} ${fmt(v)}`).join(" · ") || "—"}</div></div>
      </div>
      <div className="chips" style={{ marginBottom: 8 }}>
        {[["", `Todos ${gastos.length}`], ["venta", `De ventas ${gastos.filter((g) => g.venta_id).length}`], ["general", `Generales ${gastos.filter((g) => !g.venta_id).length}`]].map(([v, t]) => <button key={v || "t"} className={`chip ${clase === v ? "activo" : ""}`} onClick={() => setClase(v)}>{t}</button>)}
      </div>
      <div className="toolbar">
        <div className="field" style={{ minWidth: 160 }}>
          <label>Mes</label>
          <input type="month" className="filter-select" value={mes} onChange={(e) => setMes(e.target.value || mesActual())} />
        </div>
        <div style={{ flex: 1 }} />
        <button className="btn btn-ghost" title="Factura de materiales a un proveedor: se registra como compra y sus precios pasan al catálogo" onClick={() => setMateriales("nuevo")}>⇪ Factura de materiales</button>
        <button className="btn btn-primary" onClick={() => setForm({ fecha: hoyISO(), tipo: "flete", monto: "", descripcion: "", venta_id: "", comprobante: "", empresa: "", iva: "" })}>+ Nuevo gasto</button>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Fecha</th><th>Empresa</th><th>Tipo</th><th>Detalle</th><th>Venta</th><th>Comprobante</th><th>Monto</th><th>Por</th><th></th></tr></thead>
          <tbody>
            {loading ? <tr className="empty-row"><td colSpan={9}><span className="spinner"></span>Cargando...</td></tr>
              : gastos.length === 0 ? <tr className="empty-row"><td colSpan={9}>// sin gastos este mes</td></tr>
              : gastos.filter((g) => !clase || (clase === "venta" ? g.venta_id : !g.venta_id)).map((g) => (
                <tr key={g.id}>
                  <td className="mini">{fecha(g.fecha)}</td>
                  <td className="mini">{g.empresa === "kenott" ? "Kenott" : g.empresa === "tactics" ? "Tactics" : <span style={{ color: "var(--warn)" }}>sin empresa</span>}</td>
                  <td><span className="cat-badge">{TIPOS_GASTO[g.tipo] || g.tipo}</span></td>
                  <td>{g.descripcion || "—"}<div className="mini" style={{ color: "var(--text3)" }}>{g.origen || "origen no registrado (anterior)"}</div></td>
                  <td className="mini">{g.venta_numero ? `${g.venta_numero} · ${g.venta_cliente || ""}` : "General"}</td>
                  <td className="mini">{g.comprobante || "—"}{g.con_documento && <div><button className="link mini" onClick={() => verArchivo(`/ordenes-compra/gastos/${g.id}/documento`, g.comprobante || "documento")}>📎 ver</button></div>}</td>
                  <td className="price-cell">{fmt(g.monto)}{Number(g.iva) > 0 && <div className="mini">IVA {fmt(g.iva)}</div>}</td>
                  <td className="mini">{g.creado_por || ""}</td>
                  <td><div className="actions">
                    <button className="btn btn-ghost btn-sm" onClick={() => setForm({ ...g, venta_id: g.venta_id || "" })}>Editar</button>
                    <button className="btn btn-ghost btn-sm" title="Es una compra de materiales: subir su factura, pasa a Compras y actualiza el catálogo" onClick={() => setMateriales(g)}>Es compra de materiales</button>
                    <button className="btn btn-danger btn-sm" onClick={() => eliminar(g)}>✕</button>
                  </div></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {form && (
        <Modal titulo={form.id ? "// Editar gasto" : "// Nuevo gasto"} onClose={() => setForm(null)}
          footer={<>
            <button className="btn btn-ghost" onClick={() => setForm(null)}>Cancelar</button>
            <button className="btn btn-primary" onClick={guardar} disabled={!(Number(form.monto) > 0)}>Guardar</button>
          </>}>
          <div className="fields-row">
            <div className="field"><label>Fecha</label><input type="date" value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} /></div>
            <div className="field"><label>Tipo</label>
              <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
                {Object.entries(TIPOS_GASTO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          </div>
          <div className="fields-row">
            <div className="field"><label>Empresa</label>
              <select value={form.empresa || ""} onChange={(e) => setForm({ ...form, empresa: e.target.value })}>
                <option value="">{form.venta_id ? "La de la venta" : "— Elegir —"}</option><option value="kenott">Kenott</option><option value="tactics">Tactics</option>
              </select></div>
            <div className="field"><label>IVA de la factura (si tiene)</label>
              <div style={{ display: "flex", gap: 6 }}>
                <input type="number" min="0" style={{ flex: 1, minWidth: 0 }} value={form.iva || ""} onChange={(e) => setForm({ ...form, iva: e.target.value })} placeholder="Vacío si es boleta" />
                {Number(form.monto) > 0 && <button type="button" className="btn btn-ghost btn-sm" title="Calcular: monto total × 19/119" onClick={() => setForm({ ...form, iva: Math.round(Number(form.monto) * 19 / 119) })}>19%</button>}
              </div></div>
          </div>
          <div className="fields-row">
            <div className="field"><label>Monto total (con IVA)</label><input type="number" value={form.monto} onChange={(e) => setForm({ ...form, monto: e.target.value })} /></div>
            <div className="field"><label>Comprobante</label><input value={form.comprobante || ""} onChange={(e) => setForm({ ...form, comprobante: e.target.value })} placeholder="N° boleta / factura" /></div>
          </div>
          <div className="field"><label>Detalle</label><input value={form.descripcion || ""} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} placeholder="Ej: Flete a Curicó" /></div>
          <div className="field"><label>Asociar a una venta (opcional)</label>
            <select value={form.venta_id} onChange={(e) => setForm({ ...form, venta_id: e.target.value })}>
              <option value="">— Gasto general del mes —</option>
              {ventas.map((v) => <option key={v.id} value={v.id}>{v.numero} · {v.cliente_nombre || "Sin cliente"} · {fmt(v.subtotal)}</option>)}
            </select>
          </div>
        </Modal>
      )}
      {materiales && <FacturaCompra gasto={materiales === "nuevo" ? null : materiales} notify={notify} onClose={() => setMateriales(null)} onListo={() => cargar()} />}
    </>
  );
}
