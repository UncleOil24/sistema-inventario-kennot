import { useState, useEffect } from "react";
import { Modal } from "./ui";
import { api, fmt, subirArchivo } from "./lib";

const nro = (x) => String(x || "").replace(/\D/g, "").replace(/^0+/, "");

// Anular compras y venta: muestra lo que tiene la venta y qué pasa con cada cosa. Compras recibidas → inventario o
// anular (devolución); borradores se descartan; factura emitida → requisito: su nota de crédito (se sube aquí y se revisa).
export function AnularVenta({ venta, notify, onClose, onHecho }) {
  const [r, setR] = useState(null);
  const [motivo, setMotivo] = useState("");
  const [compras, setCompras] = useState({});
  const [enviando, setEnviando] = useState(false);
  const [ncSubiendo, setNcSubiendo] = useState(null);
  const [ncError, setNcError] = useState("");
  const cargar = () => api(`/ventas/${venta.id}/anulacion`).then((x) => {
    setR(x);
    setCompras((c) => Object.fromEntries(x.compras_recibidas.map((o) => [o.id, c[o.id] || "inventario"])));
  }).catch((e) => { notify(e.message, "danger"); onClose(); });
  useEffect(() => { cargar(); }, [venta.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Nota de crédito: se lee y se revisa que sea NC, que referencie la factura y que sea por el total
  const subirNC = async (f, archivo) => {
    if (!archivo) return;
    setNcSubiendo(f.numero); setNcError("");
    try {
      const d = await subirArchivo(`/ventas/${venta.id}/sii/leer`, archivo);
      if (d.tipo !== "nota_credito") throw new Error(`Ese documento no es una nota de crédito (se leyó como ${String(d.tipo || "otro").replace("_", " ")}${d.folio ? ` N° ${d.folio}` : ""}). Sube la NC emitida en el SII.`);
      if (!d.folio) throw new Error("No se pudo leer el N° de la nota de crédito. Prueba con el PDF o el XML del SII.");
      const ref = nro(d.referencia_factura);
      if (ref && ref !== nro(f.numero)) throw new Error(`La NC ${d.folio} corrige la factura ${d.referencia_factura}, no la ${f.numero}.`);
      if (!ref) throw new Error(`La NC ${d.folio} no muestra a qué factura corrige: debe referenciar la factura ${f.numero}.`);
      const total = Math.abs(Math.round(Number(d.total) || 0));
      if (Math.abs(total - f.falta) > 2) throw new Error(`La NC ${d.folio} es por ${fmt(total)} y para anular la factura ${f.numero} debe ser por ${fmt(f.falta)}.`);
      await api(`/ventas/${venta.id}/sii/registrar`, { method: "POST", body: { tipo: "nota_credito", folio: d.folio, fecha: d.fecha, monto: total, referencia: f.numero, nc_efecto: "rebaja", archivo_token: d.archivo_token } });
      notify(`✓ Nota de crédito ${d.folio} registrada (anula la factura ${f.numero})`);
      await cargar();
    } catch (e) { setNcError(e.message); }
    finally { setNcSubiendo(null); }
  };

  const confirmar = async () => {
    setEnviando(true);
    try {
      await api(`/ventas/${venta.id}/anular`, { method: "POST", body: { motivo, compras } });
      notify(`Venta ${venta.numero} anulada`);
      onHecho();
    } catch (e) { notify(e.message, "danger"); }
    finally { setEnviando(false); }
  };
  const bloq = (r?.bloqueos || []).filter((b) => b.tipo !== "compras");
  const aInv = (r?.compras_recibidas || []).filter((o) => compras[o.id] === "inventario");
  const aAnular = (r?.compras_recibidas || []).filter((o) => compras[o.id] === "anular");
  return (
    <Modal titulo={`// Anular compras y venta ${venta.numero}`} onClose={onClose} ancho={720}
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-danger" disabled={!r?.puede || !motivo.trim() || enviando} onClick={confirmar}>
          {enviando ? "Anulando..." : aInv.length ? `Anular venta y pasar ${aInv.length} compra(s) a inventario` : "Anular compras y venta"}</button>
      </>}>
      {!r ? <div className="cot-empty"><span className="spinner"></span>Revisando la venta...</div> : <>
        <div className="aviso aviso-rojo-claro" style={{ marginBottom: 10 }}>⚠ La venta sale de los montos (ventas, compras, utilidad e IVA). Los productos y precios del catálogo <strong>no se borran</strong>. Queda anulada y se puede consultar.</div>
        <div className="mini" style={{ marginBottom: 8 }}>{r.cliente || venta.cliente_nombre || "Sin cliente"} · {fmt(r.total ?? venta.total)} con IVA{venta.orden_compra_cliente ? ` · OC ${venta.orden_compra_cliente}` : ""}</div>

        {r.facturas_sin_nc.length > 0 && <div className="panel" style={{ marginBottom: 10 }}>
          <div className="panel-titulo">Factura emitida: falta la nota de crédito</div>
          <div className="mini" style={{ marginBottom: 6 }}>Para anular una venta facturada se necesita la NC emitida en el SII. Súbela aquí (PDF, XML o foto): se revisa que sea una nota de crédito, que corrija esa factura y que sea por el total.</div>
          {r.facturas_sin_nc.map((f) => <div key={f.numero} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "4px 0" }}>
            <span>Factura <strong>N° {f.numero}</strong> · {fmt(f.monto)}{f.nc ? ` · ya tiene NC por ${fmt(f.nc)}` : ""}</span>
            <label className="btn btn-primary btn-sm" style={{ cursor: "pointer" }}>{ncSubiendo === f.numero ? "Revisando…" : "⇪ Subir nota de crédito"}
              <input type="file" accept="application/pdf,image/*,.xml" style={{ display: "none" }} disabled={!!ncSubiendo} onChange={(e) => { subirNC(f, e.target.files?.[0]); e.target.value = ""; }} /></label>
          </div>)}
          {ncError && <div className="aviso-fila peligro">✗ {ncError}</div>}
        </div>}
        {r.notas_credito.length > 0 && <div className="mini" style={{ marginBottom: 8, color: "var(--success)" }}>✓ Notas de crédito: {r.notas_credito.map((n) => `N° ${n.numero} (${fmt(n.monto)}${n.referencia ? `, factura ${n.referencia}` : ""})`).join(" · ")}</div>}

        {r.compras_recibidas.length > 0 && <div className="panel" style={{ marginBottom: 10 }}>
          <div className="panel-titulo">Compras ya recibidas: ¿qué pasa con cada una?</div>
          <div className="mini" style={{ marginBottom: 6 }}>A inventario: los productos quedan en la bodega de materiales con su costo, para usarlos en otra venta. Anular: se devuelven al proveedor.</div>
          {r.compras_recibidas.map((o) => <div key={o.id} className="compra-decidir">
            <div><strong>{o.numero}</strong> {o.proveedor}{o.documento ? ` · F ${o.documento}` : ""} · {fmt(o.neto)} neto<div className="mini">{o.productos.join(" · ")}</div></div>
            <div className="chips">
              <button className={`chip ${compras[o.id] === "inventario" ? "activo" : ""}`} onClick={() => setCompras({ ...compras, [o.id]: "inventario" })}>📦 A inventario</button>
              <button className={`chip ${compras[o.id] === "anular" ? "activo" : ""}`} onClick={() => setCompras({ ...compras, [o.id]: "anular" })}>✗ Anular (devolución)</button>
            </div>
          </div>)}
        </div>}

        {bloq.filter((b) => b.tipo !== "nc").length > 0 && <div className="aviso" style={{ color: "var(--danger)", borderColor: "rgba(184,56,44,.35)", background: "rgba(184,56,44,.06)", marginBottom: 10 }}>
          <strong>Antes de anular:</strong>
          <ul style={{ margin: "6px 0 0 18px" }}>{bloq.filter((b) => b.tipo !== "nc").map((b) => <li key={b.que} style={{ marginBottom: 4 }}>{b.que}<div className="mini">→ {b.donde}</div></li>)}</ul>
        </div>}

        <div className="mod-queda"><div className="mod-titulo">Así queda</div><ul>
          <li>{venta.numero} queda <strong>anulada</strong> y fuera de los montos.</li>
          {aInv.length > 0 && <li>📦 Inventario sube {fmt(aInv.reduce((a, o) => a + o.neto, 0))} neto: {aInv.map((o) => o.numero).join(", ")}.</li>}
          {aAnular.length > 0 && <li>✗ Se anulan {aAnular.map((o) => o.numero).join(", ")} (avisa al proveedor la devolución).</li>}
          {r.compras_pedidas.length > 0 && <li>Se descartan las órdenes sin factura: {r.compras_pedidas.map((o) => `${o.numero} (${o.proveedor})`).join(", ")}. Avisa al proveedor.</li>}
          {r.facturas.length > 0 && <li>Las facturas quedan con su nota de crédito (el IVA débito se rebaja).</li>}
          <li>La cotización vuelve a <strong>Enviadas</strong>. Catálogo y precios no cambian.</li>
        </ul></div>
        <div className="field" style={{ marginTop: 10 }}>
          <label>Motivo (obligatorio)</label>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: el cliente anuló la OC / error al registrar" disabled={!r.puede} />
          {!r.puede && <span className="mini" style={{ color: "var(--danger)" }}>Falta resolver lo de arriba para poder anular.</span>}
        </div>
      </>}
    </Modal>
  );
}

// Pasar a inventario: elegir uno, algunos o todos los productos comprados (recibidos) de la venta
export function PasarInventario({ venta, lineas, notify, onClose, onHecho, onAnular, marcarTodo = false }) {
  const comprados = (lineas || []).filter((l) => ["comprado", "parcial"].includes(l.estado) && (l.compras || []).some((c) => c.estado === "recibida"));
  const [sel, setSel] = useState(() => new Set(marcarTodo ? comprados.map((l) => l.indice) : []));
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const todos = comprados.length > 0 && sel.size === comprados.length;
  const pasar = async () => {
    setEnviando(true);
    try {
      const ids = [...new Set(comprados.filter((l) => sel.has(l.indice)).map((l) => Number(l.producto_id)))];
      const r = await api(`/ventas/${venta.id}/a-inventario`, { method: "POST", body: todos ? { todo: true, motivo } : { producto_ids: ids, motivo } });
      notify(`✓ A inventario: ${r.hechos.join(" · ")}`);
      onHecho(todos);
    } catch (e) { notify(e.message, "danger"); } finally { setEnviando(false); }
  };
  return (
    <Modal titulo={`// Pasar a inventario · ${venta.numero}`} onClose={onClose} ancho={680}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={!sel.size || enviando} onClick={pasar}>{enviando ? "Pasando…" : `Pasar ${sel.size} producto(s) a inventario`}</button></>}>
      <div className="mini" style={{ marginBottom: 8 }}>Lo comprado de estos productos sale de la venta y queda en la <strong>bodega de materiales</strong> con su costo, para usarlo en otra venta con "OK stock". Si pasas todos, después puedes anular la venta.</div>
      {!comprados.length ? <div className="mini">No hay productos comprados (recibidos) en esta venta.</div> : <>
        <label className="mini" style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6 }}><input type="checkbox" checked={todos} onChange={(e) => setSel(e.target.checked ? new Set(comprados.map((l) => l.indice)) : new Set())} /> Todos</label>
        {comprados.map((l) => <label key={l.indice} className="fila-check">
          <input type="checkbox" checked={sel.has(l.indice)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(l.indice); else n.delete(l.indice); setSel(n); }} />
          <span style={{ flex: 1 }}>{l.descripcion_cliente || l.nombre}<span className="mini"> · {(l.compras || []).filter((c) => c.estado === "recibida").map((c) => `${c.numero} ${c.proveedor} (${c.cantidad})`).join(", ")}</span></span>
        </label>)}
        <div className="field" style={{ marginTop: 8 }}><label>Motivo (queda en el historial)</label><input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: el cliente anuló / sobró material" /></div>
        {todos && onAnular && <div className="mini" style={{ marginTop: 6 }}>Pasando todo, la venta queda sin compras: luego usa <strong>Anular compras y venta</strong>.</div>}
      </>}
    </Modal>
  );
}
