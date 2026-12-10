import { useState, useEffect, useCallback } from "react";
import { Modal, confirmar, conAvisoDuplicado, GastoVenta } from "./ui";
import { verArchivo } from "./Visor";
import { api, fmt, fecha, hoyISO, TIPOS_GASTO } from "./lib";
import FacturaCompra from "./FacturaCompra";

const mesActual = () => hoyISO().slice(0, 7);

const PERIODOS_G = [["semana", "Esta semana"], ["mes", "Este mes"], ["mes_ant", "Mes anterior"], ["3m", "Últimos 3 meses"], ["anio", "Este año"]];
function rangoDe(k) {
  const h = hoyISO(); const d = new Date(`${h}T12:00:00`); const iso = (x) => x.toISOString().slice(0, 10);
  if (k === "semana") { const l = new Date(d); l.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return { desde: iso(l), hasta: h }; }
  if (k === "mes_ant") return { desde: iso(new Date(d.getFullYear(), d.getMonth() - 1, 1, 12)), hasta: iso(new Date(d.getFullYear(), d.getMonth(), 0, 12)) };
  if (k === "3m") { const p = new Date(d); p.setMonth(d.getMonth() - 3); return { desde: iso(p), hasta: h }; }
  if (k === "anio") return { desde: `${h.slice(0, 4)}-01-01`, hasta: h };
  return { desde: `${h.slice(0, 8)}01`, hasta: h };
}

export default function Gastos({ notify }) {
  const mes = mesActual();
  const [gastos, setGastos] = useState([]);
  const [ventas, setVentas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [materiales, setMateriales] = useState(null); // gasto que en realidad es compra de materiales (o "nuevo")
  const [resumen, setResumen] = useState(null);
  const [clase, setClase] = useState(""); // "" todos · venta · general
  // Período: chips (semana, mes, mes anterior, 3 meses, año) o fechas a mano
  const hoy0 = hoyISO();
  const [rango, setRango] = useState({ desde: `${hoy0.slice(0, 8)}01`, hasta: hoy0, k: "mes" });
  const [vista, setVista] = useState(() => { try { return localStorage.getItem("gastos_vista") || "venta"; } catch { return "venta"; } }); // lista | venta
  const [orden, setOrden] = useState("desc");
  const [conectar, setConectar] = useState(null); // { gasto, venta } para cargar el material a líneas de la venta
  const [asignar, setAsignar] = useState(null); // gasto al que se le cambia la venta

  const cargar = useCallback(async () => {
    setLoading(true);
    try { const [g, r] = await Promise.all([api(`/gastos?desde=${rango.desde}&hasta=${rango.hasta}`), api(`/gastos/resumen?mes=${mes}&desde=${rango.desde}&hasta=${rango.hasta}`).catch(() => null)]); setGastos(g); setResumen(r); } catch (e) { notify(e.message, "danger"); }
    finally { setLoading(false); }
  }, [mes, rango, notify]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { api("/ventas?estado=emitida").then(setVentas).catch(() => {}); }, []);

  const guardar = async () => {
    try {
      const body = { ...form, monto: Number(form.monto), venta_id: form.venta_id || null, iva: Number(form.iva) || null };
      if (form.id) { if (!(await conAvisoDuplicado((ok) => api(`/gastos/${form.id}`, { method: "PUT", body: { ...body, confirmar_duplicado: ok } })))) return; }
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
        <div className="rep-periodo" style={{ margin: 0, flex: "1 1 520px" }}>
          <span className="chips" style={{ margin: 0 }}>{PERIODOS_G.map(([k, t]) => <button key={k} className={`chip ${rango.k === k ? "activo" : ""}`} onClick={() => setRango({ ...rangoDe(k), k })}>{t}</button>)}</span>
          <span className="rep-fechas"><input type="date" value={rango.desde} onChange={(e) => setRango({ ...rango, desde: e.target.value, k: null })} /> → <input type="date" value={rango.hasta} onChange={(e) => setRango({ ...rango, hasta: e.target.value, k: null })} /></span>
        </div>
        <span className="chips" style={{ margin: 0 }}>{[["venta", "Por venta"], ["lista", "Lista"]].map(([k, t]) => <button key={k} className={`chip ${vista === k ? "activo" : ""}`} onClick={() => { setVista(k); try { localStorage.setItem("gastos_vista", k); } catch { /* */ } }}>{t}</button>)}</span>
        <div style={{ flex: 1 }} />
        <button className="btn btn-ghost" title="Factura de materiales a un proveedor: se registra como compra y sus precios pasan al catálogo" onClick={() => setMateriales("nuevo")}>⇪ Factura de materiales</button>
        <button className="btn btn-primary" onClick={() => setForm({ fecha: hoyISO(), tipo: "flete", monto: "", descripcion: "", venta_id: "", comprobante: "", empresa: "", iva: "" })}>+ Nuevo gasto</button>
      </div>
      {(() => {
        const visibles = gastos.filter((g) => !clase || (clase === "venta" ? g.venta_id : !g.venta_id))
          .sort((x, y) => (orden === "desc" ? -1 : 1) * (String(x.fecha).localeCompare(String(y.fecha)) || x.id - y.id));
        const neto = (g) => Number(g.monto) - Number(g.iva || 0);
        const fila = (g, conVenta) => (
          <tr key={g.id}>
            <td className="mini">{fecha(g.fecha)}</td>
            <td className="mini">{g.empresa === "kenott" ? "Kenott" : g.empresa === "tactics" ? "Tactics" : <span style={{ color: "var(--warn)" }}>sin empresa</span>}</td>
            <td><span className="cat-badge">{TIPOS_GASTO[g.tipo] || g.tipo}</span></td>
            <td>{g.descripcion || "—"}<div className="mini" style={{ color: "var(--text3)" }}>{g.origen || "origen no registrado (anterior)"}</div></td>
            {conVenta && <td className="mini">{g.venta_numero ? `${g.venta_numero} · ${g.venta_cliente || ""}` : <span style={{ color: "var(--warn)" }}>General</span>}</td>}
            <td className="mini">{g.comprobante || "—"}{g.con_documento && <div><button className="link mini" onClick={() => verArchivo(`/ordenes-compra/gastos/${g.id}/documento`, g.comprobante || "documento")}>📎 ver</button></div>}</td>
            <td className="price-cell">{fmt(neto(g))}<div className="mini">{Number(g.iva) > 0 ? `+ IVA ${fmt(g.iva)} = ${fmt(g.monto)}` : "sin IVA (boleta)"}</div></td>
            <td style={{ minWidth: 330 }}><div className="gastos-acciones">
              <button className="btn btn-ghost btn-sm" title="Cambiar a qué venta se carga (o dejarlo como gasto general)" onClick={() => setAsignar({ ...g, venta_id: g.venta_id || "" })}>{g.venta_id ? "⇄ Cambiar venta" : "→ Cargar a una venta"}</button>
              {g.venta_id && <button className="btn btn-ghost btn-sm" title="Era material de la venta: se carga a sus líneas de producto (pasa a compra, sin duplicar)" onClick={async () => { try { setConectar({ gasto: g, venta: await api(`/ventas/${g.venta_id}`) }); } catch (e) { notify(e.message, "danger"); } }}>↔ A líneas de producto</button>}
              <button className="btn btn-ghost btn-sm" onClick={() => setForm({ ...g, venta_id: g.venta_id || "" })}>Editar</button>
              <button className="btn btn-ghost btn-sm" title="Factura de materiales: pasa a Compras y actualiza el catálogo" onClick={() => setMateriales(g)}>Es compra</button>
              <button className="btn btn-danger btn-sm" onClick={() => eliminar(g)}>✕</button>
            </div></td>
          </tr>
        );
        const cabeza = (conVenta) => <thead><tr><th className="clickable" onClick={() => setOrden(orden === "desc" ? "asc" : "desc")} title="Ordenar por fecha">Fecha {orden === "desc" ? "▼" : "▲"}</th><th>Empresa</th><th>Tipo</th><th>Detalle</th>{conVenta && <th>Venta</th>}<th>Comprobante</th><th>Neto</th><th></th></tr></thead>;
        if (loading) return <div className="table-wrap"><div className="cot-empty"><span className="spinner"></span>Cargando...</div></div>;
        if (!visibles.length) return <div className="table-wrap"><div className="cot-empty">// sin gastos en el período</div></div>;
        if (vista === "lista") return <div className="table-wrap"><table className="table">{cabeza(true)}<tbody>{visibles.map((g) => fila(g, true))}</tbody></table></div>;
        // Por venta: cada venta con sus gastos y su total; los generales al final
        const grupos = new Map();
        for (const g of visibles) { const k = g.venta_id || 0; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(g); }
        const claves = [...grupos.keys()].sort((x, y) => (x === 0) - (y === 0) || String(grupos.get(y)[0].venta_numero || "").localeCompare(String(grupos.get(x)[0].venta_numero || ""), "es", { numeric: true }));
        return claves.map((k) => { const xs = grupos.get(k); return <div key={k} className="panel gasto-grupo">
          <div className="gasto-grupo-cab"><b>{k ? `${xs[0].venta_numero} · ${xs[0].venta_cliente || ""}` : "Gastos generales (sin venta)"}</b>
            <span className="mini">{xs.length} gasto(s) · neto <b>{fmt(xs.reduce((a, g) => a + neto(g), 0))}</b> · IVA {fmt(xs.reduce((a, g) => a + Number(g.iva || 0), 0))} · con IVA {fmt(xs.reduce((a, g) => a + Number(g.monto), 0))}</span></div>
          <div className="table-wrap" style={{ margin: 0 }}><table className="table table-compacta">{cabeza(false)}<tbody>{xs.map((g) => fila(g, false))}</tbody></table></div>
        </div>; });
      })()}

      {asignar && <Modal titulo={`// ${asignar.venta_id ? "Cambiar venta" : "Cargar a una venta"} · ${TIPOS_GASTO[asignar.tipo] || asignar.tipo} ${fmt(asignar.monto)}`} onClose={() => setAsignar(null)} ancho={560}
        footer={<><button className="btn btn-ghost" onClick={() => setAsignar(null)}>Cancelar</button>
          <button className="btn btn-primary" onClick={async () => { try { if (!(await conAvisoDuplicado((ok) => api(`/gastos/${asignar.id}`, { method: "PUT", body: { ...asignar, venta_id: asignar.venta_id || null, confirmar_duplicado: ok } })))) return; notify(asignar.venta_id ? "✓ Gasto cargado a la venta (baja su utilidad)" : "✓ Quedó como gasto general"); setAsignar(null); cargar(); } catch (e) { notify(e.message, "danger"); } }}>Guardar</button></>}>
        <div className="mini" style={{ marginBottom: 8 }}>{asignar.descripcion || ""} · {fecha(asignar.fecha)}. El gasto pasa a esa venta y su utilidad baja; se ve igual en Comercial, Operativo y Finanzas.</div>
        <div className="field"><label>Venta</label>
          <select value={asignar.venta_id} onChange={(e) => setAsignar({ ...asignar, venta_id: e.target.value })}>
            <option value="">— Gasto general (sin venta) —</option>
            {ventas.map((v) => <option key={v.id} value={v.id}>{v.numero} · {v.cliente_nombre || "Sin cliente"} · {fecha(v.fecha)}</option>)}
          </select></div>
      </Modal>}
      {conectar && <GastoVenta ventas={[conectar.venta]} notify={notify} onClose={() => setConectar(null)} onListo={() => { setConectar(null); cargar(); }}
        inicial={{ gasto: conectar.gasto, gasto_id: conectar.gasto.id, venta_id: conectar.venta.id, total: Number(conectar.gasto.monto), iva: Number(conectar.gasto.iva) || 0, descripcion: conectar.gasto.descripcion,
          tipo_documento: Number(conectar.gasto.iva) > 0 ? "factura" : "boleta", documento: String(conectar.gasto.comprobante || "").replace(/^(FACT|BOL)\.?\s*/i, ""),
          proveedor: String(conectar.gasto.descripcion || "").split(" · ").slice(1).join(" ") || "", fecha: String(conectar.gasto.fecha || "").slice(0, 10), empresa: conectar.gasto.empresa || conectar.venta.empresa }} />}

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
