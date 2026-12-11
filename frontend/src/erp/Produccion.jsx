// Finanzas y Control · Producción: lo que produce cada área (Comercial y Operativo) y todos los números de gerencia.
// Aquí se trabaja: ver cada cotización con sus productos (y corregir el producto enlazado), abrir las oportunidades,
// enviar mensajes a Comercial y ver lo que respondió. Lo que hizo gerencia va aparte, en gris.
import { useState, useEffect, useCallback } from "react";
import { api, fmt, fecha, hoyISO, fichaMP } from "./lib";
import { Modal, Cargando, BotonComercial, SelectorProducto, CabCalida } from "./ui";
import ActividadComercial from "./ActividadComercial";
import EmbudoCotizaciones from "./Embudo";
import Dashboard from "./Dashboard";
import { DetalleLicitacion } from "./Licitaciones";
import { NuevoDesdeLinea } from "./ImportarLista";

const PERIODOS = [["hoy", "Hoy"], ["semana", "Esta semana"], ["mes", "Este mes"], ["mes_pasado", "Mes pasado"]];
function rango(p) {
  const h = new Date(`${hoyISO()}T12:00:00`);
  const iso = (d) => d.toLocaleDateString("sv-SE");
  if (p === "hoy") return [iso(h), iso(h)];
  if (p === "semana") { const l = new Date(h); l.setDate(h.getDate() - ((h.getDay() + 6) % 7)); return [iso(l), iso(h)]; }
  if (p === "mes_pasado") return [iso(new Date(h.getFullYear(), h.getMonth() - 1, 1)), iso(new Date(h.getFullYear(), h.getMonth(), 0))];
  return [iso(new Date(h.getFullYear(), h.getMonth(), 1)), iso(h)];
}
const DIAS_ACT = { hoy: "1", semana: "7", mes: "30", mes_pasado: "90" };
const esGerencia = (por) => /\((Gerencia|Administrador)/i.test(por || "");
const nombre = (por) => String(por || "Sin registro").replace(/ \(.*\)$/, "");
const Empresa = ({ e }) => <span className={`estado ${e === "tactics" ? "estado-info" : "estado-ok"}`}>{e === "tactics" ? "Tactics" : e === "ambas" ? "Ambas" : "Kenott"}</span>;
const Quien = ({ por }) => <span className="mini" style={{ color: esGerencia(por) ? "var(--text3)" : undefined }}>{nombre(por)}{esGerencia(por) ? " · gerencia" : ""}</span>;
const ESTADO_COT = { cotizacion: ["Esperando respuesta", "var(--warn)", "warn"], aceptada: ["✓ Ganada (venta)", "var(--success)", "ok"], rechazada: ["✗ Perdida", "var(--text3)", "danger"], vencida: ["Vencida sin marcar", "var(--danger)", "danger"] };
// Estado en un recuadro de color, igual que en las otras áreas
const EstadoCot = ({ e, motivo }) => { const [t, , tono] = ESTADO_COT[e] || [e, null, "neutral"]; return <span className={`estado estado-${tono}`} title={motivo || undefined}>{t}</span>; };
const hora = (f) => new Date(f).toLocaleString("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

// --- Cotización con sus productos: lo que pidió el cliente y el producto del catálogo enlazado (se puede corregir) ---
export function CotizacionProductos({ id, notify, onClose, onCambio }) {
  const [c, setC] = useState(null);
  const [catalogo, setCatalogo] = useState(null);
  const [editando, setEditando] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [crear, setCrear] = useState(null); // línea para la que se crea un producto nuevo en el catálogo
  const cargar = useCallback(() => api(`/cotizaciones/${id}`).then(setC).catch((e) => { notify(e.message, "danger"); onClose(); }), [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { cargar(); }, [cargar]);
  const abrirEdicion = (k) => { setEditando(k); if (!catalogo) api("/productos").then(setCatalogo).catch((e) => notify(e.message, "danger")); };
  const cambiar = async (k, p) => {
    if (!p) return;
    setGuardando(true);
    try { setC(await api(`/cotizaciones/${id}/cambiar-producto`, { method: "POST", body: { linea: k, producto_id: p.id } })); setEditando(null); notify(`✓ Línea ${k + 1}: ahora enlazada a «${p.nombre}» (queda en el historial)`); onCambio?.(); }
    catch (e) { notify(e.message, "danger"); } finally { setGuardando(false); }
  };
  const ver = () => import("./Visor").then((m) => m.verArchivo(`/cotizaciones/${id}/pdf?ver=1`, `Cotización ${c?.numero}.pdf`)).catch((e) => notify(e.message, "danger"));
  const editable = c && c.estado !== "aceptada" && !c.venta_id;
  return (
    <Modal titulo={c ? `// Cotización N° ${c.numero} · ${c.cliente || ""}` : "// Cotización"} onClose={onClose} ancho={1000}
      footer={<>
        {c && <button className="btn btn-ghost" onClick={ver}>📄 Ver PDF</button>}
        {c && <BotonComercial className="btn btn-ghost" texto="📌 Pedir a Comercial" tipo="cotizacion" refId={c.id} referencia={`Cotización N° ${c.numero} · ${c.cliente || ""}${c.id_solicitud ? ` · ID ${c.id_solicitud}` : ""}`}
          sugerencias={["Revisa el producto de la línea… está mal enlazado", "Revisa el estado en el portal y márcala Ganada o Perdida", "Haz seguimiento a esta cotización"]} notify={notify} />}
        <button className="btn btn-ghost" onClick={onClose}>Cerrar</button>
      </>}>
      {!c ? <Cargando /> : <>
        <div className="mini" style={{ marginBottom: 8 }}>
          <Empresa e={c.empresa} /> · {c.id_solicitud ? `ID ${c.id_solicitud} · ` : ""}{c.nombre_cotizacion || ""} · {fecha(c.fecha)} · por {nombre(c.creado_por)} · <EstadoCot e={c.estado} motivo={c.motivo_estado} />
          {c.id_solicitud && fichaMP(c.id_solicitud) && <> · <a href={fichaMP(c.id_solicitud)} target="_blank" rel="noreferrer">Portal ↗</a></>}
        </div>
        <div className="stats" style={{ marginBottom: 10 }}>
          <div className="stat-card"><div className="stat-label">Neto</div><div className="stat-value" style={{ fontSize: 18 }}>{fmt(c.subtotal)}</div><div className="mini">total con IVA {fmt(c.total)}</div></div>
          {c.costo_total != null && <div className="stat-card"><div className="stat-label">Costo (neto)</div><div className="stat-value" style={{ fontSize: 18 }}>{fmt(c.costo_total)}</div><div className="mini">según el catálogo enlazado</div></div>}
          {c.costo_total != null && <div className="stat-card"><div className="stat-label">Margen</div><div className="stat-value" style={{ fontSize: 18, color: c.subtotal - c.costo_total < 0 ? "var(--danger)" : "var(--success)" }}>{fmt(c.subtotal - c.costo_total)}</div><div className="mini">{c.subtotal ? Math.round(((c.subtotal - c.costo_total) / c.subtotal) * 100) : 0}% del neto</div></div>}
          <div className="stat-card"><div className="stat-label">Líneas</div><div className="stat-value" style={{ fontSize: 18 }}>{(c.items || []).length}</div><div className="mini">{(c.items || []).filter((i) => !i.producto_id).length} sin producto · {(c.items || []).filter((i) => i.caso === "similar").length} similares</div></div>
        </div>
        {!editable && <div className="aviso" style={{ marginBottom: 8 }}>Ya es una venta: el producto se corrige en la venta (Operativo).</div>}
        <div className="table-wrap"><table className="table table-compacta">
          <thead><tr><th>#</th><th>Pide el cliente</th><th>Producto del catálogo enlazado</th><th style={{ textAlign: "right" }}>Cant.</th><th style={{ textAlign: "right" }}>Precio unit.</th>{c.costo_total != null && <th style={{ textAlign: "right" }}>Costo unit.</th>}<th></th></tr></thead>
          <tbody>{(c.items || []).map((i, k) => <tr key={k} style={{ background: !i.producto_id ? "rgba(200,60,60,.06)" : i.caso === "similar" ? "rgba(230,160,40,.08)" : undefined }}>
            <td className="mini">{k + 1}</td>
            <td style={{ maxWidth: 280 }}>{i.descripcion_cliente || <span className="mini">—</span>}</td>
            <td style={{ minWidth: 280 }}>{editando === k ? <><div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <SelectorProducto valor={i.producto_id ? { id: i.producto_id, codigo: i.codigo, nombre: i.nombre } : null} productos={catalogo || []} permitirNinguno={false} onChange={(p) => cambiar(k, p)} />
                <button className="btn btn-ghost btn-sm" disabled={guardando} onClick={() => setEditando(null)}>✕</button></div>
              <button className="link mini" style={{ marginTop: 4 }} onClick={() => setCrear(k)}>+ No está en el catálogo: crear producto nuevo</button></>
              : i.producto_id ? <><span className="mini">{i.codigo}</span> {i.nombre}{i.caso === "similar" && <span className="estado estado-warn" style={{ marginLeft: 6 }}>similar</span>}</>
              : <span style={{ color: "var(--danger)" }}>Sin producto del catálogo</span>}
              {i.nota_interna && editando !== k && <div className="mini">{i.nota_interna}</div>}</td>
            <td className="price-cell">{i.cantidad} {String(i.unidad || "").toLowerCase()}</td>
            <td className="price-cell">{fmt(i.precio)}</td>
            {c.costo_total != null && <td className="price-cell compra">{i.costo != null ? fmt(i.costo) : "—"}</td>}
            <td>{editable && editando !== k && <button className="btn btn-ghost btn-sm" onClick={() => abrirEdicion(k)} title="Enlazar esta línea a otro producto del catálogo, o crear uno nuevo">Cambiar</button>}</td>
          </tr>)}</tbody>
        </table></div>
        <div className="mini" style={{ marginTop: 6 }}>Al cambiar el producto, el precio al cliente no cambia; el costo pasa a ser el del producto correcto, para que las compras y las alzas de precio calcen. Queda en el historial.</div>
      </>}
      {crear != null && c && <NuevoDesdeLinea esAdmin notify={notify} productos={catalogo || []}
        linea={{ descripcion: c.items[crear].descripcion_cliente || c.items[crear].nombre || "", unidad: c.items[crear].unidad || "UN" }}
        onClose={() => setCrear(null)} onCreado={(p) => { const k = crear; setCrear(null); cambiar(k, p); }} />}
    </Modal>
  );
}

// Tabla de cotizaciones con acceso a cada una
function ListaCotizaciones({ filas, abrir, notify }) {
  if (!filas.length) return <div className="mini">Ninguna en el período.</div>;
  return <div className="table-wrap" style={{ maxHeight: 460, overflow: "auto" }}><table className="table table-compacta">
    <thead><tr><th>N°</th><th>Cliente · ID</th><th>Quién</th><th>Fecha</th><th style={{ textAlign: "right" }}>Neto</th><th>Estado</th><th></th></tr></thead>
    <tbody>{filas.map((c) => { return <tr key={c.id} className="clickable" onClick={() => abrir(c.id)}>
      <td><span className="id-cell">{c.numero}</span><div><Empresa e={c.empresa} /></div></td>
      <td>{c.cliente || "—"}<div className="mini">{c.id_solicitud ? `ID ${c.id_solicitud}` : ""}{c.nombre ? ` · ${c.nombre}` : ""}</div>
        {(c.sin_producto > 0 || c.similares > 0) && <div className="mini" style={{ color: "var(--warn)" }}>{c.sin_producto ? `${c.sin_producto} sin producto` : ""}{c.sin_producto && c.similares ? " · " : ""}{c.similares ? `${c.similares} similar(es)` : ""}</div>}</td>
      <td><Quien por={c.por} /></td>
      <td className="mini">{fecha(c.fecha)}</td>
      <td className="price-cell">{fmt(c.neto)}<div className="mini">{c.lineas} línea(s)</div></td>
      <td><EstadoCot e={c.estado} motivo={c.motivo} />{c.motivo && c.estado === "rechazada" && <div className="mini">{c.motivo}</div>}</td>
      <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: "nowrap" }}>
        <button className="btn btn-primary btn-sm" onClick={() => abrir(c.id)}>Ver productos</button>{" "}
        {["cotizacion", "vencida"].includes(c.estado) && <BotonComercial texto="📌" tipo="cotizacion" refId={c.id} referencia={`Cotización N° ${c.numero} · ${c.cliente || ""}${c.id_solicitud ? ` · ID ${c.id_solicitud}` : ""}`}
          sugerencias={["Revisa el estado en el portal y márcala Ganada o Perdida", "Llama al cliente y pregunta por la respuesta", "Revisa un producto mal enlazado"]} notify={notify} />}
      </td>
    </tr>; })}</tbody>
  </table></div>;
}

export default function Produccion({ notify, irA }) {
  const [periodo, setPeriodo] = useState("mes");
  const [d, setD] = useState(null);
  const [caja, setCaja] = useState(null); // recuadro abierto
  const [verCot, setVerCot] = useState(null);
  const [lic, setLic] = useState(null);
  const [verMp, setVerMp] = useState(false);
  const [persona, setPersona] = useState(null); // { area, clave, persona }
  const [nuevas, setNuevas] = useState([]);
  const cargar = useCallback(async () => {
    const [desde, hasta] = rango(periodo);
    try { setD(await api(`/finanzas/produccion?desde=${desde}&hasta=${hasta}`)); } catch (e) { notify(e.message, "danger"); }
  }, [periodo, notify]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { api("/dashboard").then((x) => setNuevas(x.licitaciones?.detalle || [])).catch(() => {}); }, []);
  if (!d) return <Cargando />;
  const mp = d.mercado_publico;
  const suma = (xs, k = "neto") => xs.reduce((a, x) => a + (Number(x[k]) || 0), 0);
  const deArea = (xs) => xs.filter((x) => !esGerencia(x.por));
  const abrirRef = (x) => { // desde mensajes y actividad: se abre aquí mismo
    if (x.tipo === "cotizacion") { const id = Number(x.ref) && d.cot_lista.find((c) => String(c.numero) === String(x.ref))?.id; if (id) setVerCot(id); else irA("cotizaciones-buscar", x.ref); }
    else if (x.tipo === "licitacion") setLic(x.ref);
    else if (x.tipo === "venta") irA("ventas", Number(x.ref));
  };
  const CAJAS = [
    ["hoy", "📤 Cotizaciones enviadas hoy", d.cot_hoy.length, `${fmt(suma(d.cot_hoy))} neto · ${deArea(d.cot_hoy).length} de Comercial`, "var(--accent)"],
    ["periodo", `📋 Cotizaciones del período`, d.cot_lista.length, `${fmt(suma(d.cot_lista))} neto · ${d.cot_lista.filter((c) => c.estado === "cotizacion").length} esperando respuesta`],
    ["postuladas", "🏛 Postuladas en Mercado Público", d.postuladas.length, `${mp.cerrados ? Math.round((mp.cotizados / mp.cerrados) * 100) : 0}% de los que cerraron · ${fmt(suma(d.postuladas, "total"))}`, "var(--success)"],
    ["ganadas", "🏆 Ganadas (ventas)", d.ganadas.length, `${fmt(suma(d.ganadas))} neto · tasa ${(() => { const dec = d.cot_lista.filter((c) => ["aceptada", "rechazada"].includes(c.estado)).length; return dec ? Math.round((d.cot_lista.filter((c) => c.estado === "aceptada").length / dec) * 100) : 0; })()}%`, "var(--success)"],
  ];

  // Por persona: Comercial y Operativo; gerencia aparte
  const porPersona = (listas) => {
    const m = new Map();
    for (const [clave, xs, campoMonto] of listas) for (const x of xs) {
      const k = x.por || "Sin registro"; if (!m.has(k)) m.set(k, { por: k });
      const f = m.get(k); f[clave] = (f[clave] || 0) + 1; f[`${clave}_monto`] = (f[`${clave}_monto`] || 0) + (Number(x[campoMonto]) || 0);
      if (clave === "cot" && x.estado === "aceptada") f.ganadas = (f.ganadas || 0) + 1;
      if (clave === "cot" && x.estado === "rechazada") f.perdidas = (f.perdidas || 0) + 1;
    }
    return [...m.values()].sort((a, b) => (esGerencia(a.por) - esGerencia(b.por)) || ((b.cot || 0) + (b.oc || 0) - (a.cot || 0) - (a.oc || 0)));
  };
  const LISTAS = { cot: d.cot_lista, ven: d.ganadas, fac: d.detalle.facturas, oc: d.detalle.ordenes_compra, ace: d.detalle.aceptadas, con: d.detalle.confirmadas, des: d.detalle.despachadas };
  const comercial = porPersona([["cot", d.cot_lista, "neto"], ["ven", d.ganadas, "neto"], ["fac", d.detalle.facturas, "monto"]]);
  const operativo = porPersona([["oc", d.detalle.ordenes_compra, "monto"], ["ace", d.detalle.aceptadas, "monto"], ["con", d.detalle.confirmadas, "monto"], ["des", d.detalle.despachadas, "monto"]]);
  const maxCot = Math.max(1, ...comercial.map((f) => f.cot || 0));
  const maxOc = Math.max(1, ...operativo.map((f) => f.oc || 0));
  const Cifra = ({ f, clave, area, monto = true }) => f[clave] ? <button className="link" onClick={() => setPersona(persona?.por === f.por && persona?.clave === clave ? null : { area, clave, por: f.por })}>
    <b>{f[clave]}</b>{monto && f[`${clave}_monto`] ? <div className="mini">{fmt(f[`${clave}_monto`])}</div> : null}</button> : <span className="mini">—</span>;
  const TITULO = { cot: "Cotizaciones", ven: "Ventas", fac: "Facturas", oc: "Órdenes de compra", ace: "Ventas aceptadas", con: "Ventas confirmadas", des: "Despachos" };
  const DetallePersona = ({ area }) => {
    if (!persona || persona.area !== area) return null;
    const xs = LISTAS[persona.clave].filter((x) => (x.por || "Sin registro") === persona.por);
    return <div style={{ marginTop: 10 }}>
      <div className="panel-titulo" style={{ display: "flex", justifyContent: "space-between" }}><span>{TITULO[persona.clave]} de {nombre(persona.por)} ({xs.length})</span><button className="btn btn-ghost btn-sm" onClick={() => setPersona(null)}>Cerrar</button></div>
      {persona.clave === "cot" ? <ListaCotizaciones filas={xs} abrir={setVerCot} notify={notify} /> :
        <div className="table-wrap" style={{ maxHeight: 360, overflow: "auto" }}><table className="table table-compacta"><tbody>{xs.map((x, k) => <tr key={k} className="clickable" onClick={() => (persona.clave === "oc" ? irA("compras", x.id) : x.venta_id || x.id ? irA("ventas", x.venta_id || x.id) : null)}>
          <td className="id-cell">{persona.clave === "fac" ? `${x.tipo === "nota_credito" ? "NC" : "Factura"} ${x.numero}` : x.numero || x.venta}</td>
          <td>{x.cliente || x.proveedor || "—"}{x.venta && persona.clave !== "ven" && <div className="mini">venta {x.venta}</div>}</td>
          <td className="mini">{fecha(x.fecha)}</td><td className="price-cell">{fmt(x.monto ?? x.neto)}</td><td className="mini" style={{ color: "var(--accent)" }}>abrir →</td></tr>)}</tbody></table></div>}
    </div>;
  };

  return (
    <>
      <div className="toolbar">
        <div className="chips">{PERIODOS.map(([v, t]) => <button key={v} className={`chip ${periodo === v ? "activo" : ""}`} onClick={() => { setPeriodo(v); setPersona(null); }}>{t}</button>)}</div>
        <span className="mini">Del {d.desde.split("-").reverse().join("-")} al {d.hasta.split("-").reverse().join("-")} · lo que hizo gerencia va en gris</span>
      </div>

      {/* Lo más importante de la producción: cada recuadro abre su lista */}
      <div className="stats">
        {CAJAS.map(([k, t, n, sub, color]) => <div key={k} className={`stat-card clickable ${caja === k ? "activa" : ""}`} style={{ cursor: "pointer", outline: caja === k ? "2px solid var(--accent)" : undefined }} onClick={() => setCaja(caja === k ? null : k)}>
          <div className="stat-label">{t}</div><div className="stat-value" style={{ color }}>{n}</div><div className="mini">{sub}</div>
          <div className="mini" style={{ color: "var(--accent)", marginTop: 4 }}>{caja === k ? "▴ ocultar" : "▾ ver cuáles"}</div></div>)}
      </div>
      {caja && <div className="panel">
        {caja === "hoy" && <><div className="panel-titulo">Cotizaciones enviadas hoy ({d.cot_hoy.length})</div><ListaCotizaciones filas={d.cot_hoy} abrir={setVerCot} notify={notify} /></>}
        {caja === "periodo" && <><div className="panel-titulo">Cotizaciones del período ({d.cot_lista.length})</div><ListaCotizaciones filas={d.cot_lista} abrir={setVerCot} notify={notify} /></>}
        {caja === "postuladas" && <><div className="panel-titulo">Postuladas en Mercado Público ({d.postuladas.length})</div>
          {!d.postuladas.length ? <div className="mini">Ninguna en el período.</div> : <table className="table table-compacta"><tbody>{d.postuladas.map((l) => <tr key={l.codigo} className="clickable" onClick={() => setLic(l.codigo)}>
            <td>{l.nombre}<div className="mini">{l.fuente === "compra_agil" ? "Compra Ágil" : "Licitación"} · {l.codigo} · {l.organismo}</div></td>
            <td><Empresa e={l.empresa} /></td><td><Quien por={l.por} /><div className="mini">{hora(l.fecha)}</div></td>
            <td className="price-cell">{l.total ? fmt(l.total) : l.monto ? fmt(l.monto) : "—"}{l.cotizacion && <div className="mini">cot. {l.cotizacion}</div>}</td>
            <td onClick={(e) => e.stopPropagation()}>{l.cotizacion_id && <button className="btn btn-ghost btn-sm" onClick={() => setVerCot(l.cotizacion_id)}>Ver productos</button>}</td></tr>)}</tbody></table>}</>}
        {caja === "ganadas" && <><div className="panel-titulo">Ganadas: ventas del período ({d.ganadas.length})</div>
          {!d.ganadas.length ? <div className="mini">Ninguna en el período.</div> : <table className="table table-compacta"><tbody>{d.ganadas.map((v) => <tr key={v.id} className="clickable" onClick={() => irA("ventas", v.id)}>
            <td className="id-cell">{v.numero}<div><Empresa e={v.empresa} /></div></td><td>{v.cliente}{v.cotizacion && <div className="mini">desde la cotización {v.cotizacion}</div>}</td>
            <td><Quien por={v.por} /></td><td className="mini">{fecha(v.fecha)}</td><td className="price-cell">{fmt(v.neto)}</td>
            <td onClick={(e) => e.stopPropagation()}>{v.cotizacion_id && <button className="btn btn-ghost btn-sm" onClick={() => setVerCot(v.cotizacion_id)}>Ver cotización</button>}</td></tr>)}</tbody></table>}</>}
      </div>}

      {/* Mensajes con Comercial (y lo que hizo) */}
      <ActividadComercial notify={notify} irA={irA} dias={DIAS_ACT[periodo]} onAbrir={abrirRef} />

      {/* Mercado Público en un solo recuadro */}
      <div className="panel">
        <CabCalida icono="🏛" numero={mp.cerrados} titulo="procesos de Mercado Público cerraron en el período"
          frase="Cuántos postulamos, cuáles se nos pasaron y los nuevos que conviene evaluar."
          accion={<button className="btn btn-ghost btn-sm" onClick={() => setVerMp(!verMp)}>{verMp ? "▴ Ocultar" : "▾ Últimos 2 días"}</button>} />
        <div className="mp-resumen" style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "baseline" }}>
          <div><span className="stat-value" style={{ fontSize: 22 }}>{mp.cerrados}</span> <span className="mini">cerraron ({mp.compra_agil} Compra Ágil · {mp.licitaciones} licitaciones)</span></div>
          <div><b style={{ color: "var(--success)", fontSize: 18 }}>{mp.cotizados}</b> <span className="mini">postulados</span></div>
          <div><b style={{ color: mp.sin_postular ? "var(--danger)" : undefined, fontSize: 18 }}>{mp.sin_postular}</b> <span className="mini">cerraron sin postular</span></div>
          <div><b style={{ fontSize: 18 }}>{mp.descartados}</b> <span className="mini">descartados (no eran del rubro)</span></div>
          <div><b style={{ color: "var(--accent)", fontSize: 18 }}>{nuevas.length}</b> <span className="mini">nuevas abiertas por evaluar</span></div>
        </div>
        {nuevas.length > 0 && <>
          <div className="panel-titulo" style={{ marginTop: 12 }}>Nuevas por evaluar · ábrela, mira si conviene y avísale a Comercial</div>
          <table className="table table-compacta"><tbody>{nuevas.map((l) => <tr key={l.codigo} className="clickable" onClick={() => setLic(l.codigo)}>
            <td>{l.prioridad && <span title="Organismo prioritario">★ </span>}{l.nombre}<div className="mini">{l.fuente === "compra_agil" ? "Compra Ágil" : "Licitación"} · {l.codigo}{l.productos ? ` · ${l.productos} productos` : ""}{l.relevancia != null ? ` · calce ${l.relevancia}%` : ""}</div></td>
            <td className="mini">{l.organismo || "—"}</td>
            <td className="mini">{l.cierre ? `cierra ${hora(l.cierre)}` : ""}</td>
            <td className="price-cell">{l.monto ? fmt(l.monto) : "—"}</td>
            <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: "nowrap" }}><button className="btn btn-ghost btn-sm" onClick={() => setLic(l.codigo)}>Ver</button>{" "}
              <BotonComercial texto="📌 Que la evalúe" tipo="licitacion" refId={l.codigo} referencia={`${l.fuente === "compra_agil" ? "Compra Ágil" : "Licitación"} ${l.codigo} · ${l.nombre}`} sugerencias={["Evalúa esta oportunidad y cotízala", "Revisa las bases y dime si conviene", "Descártala: no nos conviene"]} notify={notify} /></td>
          </tr>)}</tbody></table>
        </>}
        {verMp && <>
          <div className="panel-titulo" style={{ marginTop: 12 }}>Cerraron en los últimos 2 días sin postular ({d.mp_2dias.length})</div>
          {!d.mp_2dias.length ? <div className="mini">Ninguno 🎉</div> : <table className="table table-compacta"><tbody>{d.mp_2dias.map((l) => <tr key={l.codigo} className="clickable" onClick={() => setLic(l.codigo)}>
            <td>{l.nombre}<div className="mini">{l.fuente === "compra_agil" ? "Compra Ágil" : "Licitación"} · {l.codigo} · {l.organismo}</div></td>
            <td className="mini">{l.estado_interno === "nueva" ? <span style={{ color: "var(--danger)" }}>nadie la abrió</span> : l.estado_interno === "cotizada" ? "cotizada, no postulada" : "revisada, sin cotizar"}{l.relevancia != null ? ` · calce ${l.relevancia}%` : ""}</td>
            <td className="mini">cerró {hora(l.fecha_cierre)}</td><td className="price-cell">{l.monto ? fmt(l.monto) : ""}</td></tr>)}</tbody></table>}
        </>}
      </div>

      {/* Cotizaciones enviadas (esperando respuesta, ganadas, perdidas) */}
      <EmbudoCotizaciones notify={notify} irA={irA} gerencia onVer={setVerCot} />

      {/* Por persona */}
      <div className="panel">
        <CabCalida icono="👥" titulo="Comercial · por persona" frase="Cotizaciones, ganadas y ventas de cada uno. Toca una cifra para ver la lista; lo de gerencia va en gris." />
        {!comercial.length ? <div className="mini">Sin movimientos en el período.</div> : <table className="table table-compacta">
          <thead><tr><th>Quién</th><th>Cotizaciones</th><th></th><th>Ganadas · perdidas</th><th>Ventas</th><th>Facturas</th></tr></thead>
          <tbody>{comercial.map((f) => { const dec = (f.ganadas || 0) + (f.perdidas || 0); return <tr key={f.por} style={{ opacity: esGerencia(f.por) ? 0.6 : 1 }}>
            <td>{nombre(f.por)}{esGerencia(f.por) && <div className="mini">cubrió gerencia</div>}</td>
            <td><Cifra f={f} clave="cot" area="com" /></td>
            <td style={{ width: "18%" }}><div style={{ background: "var(--border)", borderRadius: 4, height: 8 }}><div style={{ width: `${((f.cot || 0) / maxCot) * 100}%`, background: esGerencia(f.por) ? "var(--text3)" : "var(--accent)", height: 8, borderRadius: 4 }} /></div></td>
            <td className="mini">{f.ganadas || 0} · {f.perdidas || 0}{dec ? ` (${Math.round(((f.ganadas || 0) / dec) * 100)}%)` : ""}</td>
            <td><Cifra f={f} clave="ven" area="com" /></td><td><Cifra f={f} clave="fac" area="com" /></td>
          </tr>; })}</tbody></table>}
        <DetallePersona area="com" />
      </div>
      <div className="panel">
        <CabCalida icono="🚚" titulo="Operativo · por persona" frase="Órdenes de compra, ventas aceptadas, confirmadas y despachos. Toca una cifra para ver la lista." />
        {!operativo.length ? <div className="mini">Sin movimientos en el período.</div> : <table className="table table-compacta">
          <thead><tr><th>Quién</th><th>Órdenes de compra</th><th></th><th>Aceptadas</th><th>Confirmadas</th><th>Despachos</th></tr></thead>
          <tbody>{operativo.map((f) => <tr key={f.por} style={{ opacity: esGerencia(f.por) ? 0.6 : 1 }}>
            <td>{nombre(f.por)}{esGerencia(f.por) && <div className="mini">cubrió gerencia</div>}</td>
            <td><Cifra f={f} clave="oc" area="ope" /></td>
            <td style={{ width: "18%" }}><div style={{ background: "var(--border)", borderRadius: 4, height: 8 }}><div style={{ width: `${((f.oc || 0) / maxOc) * 100}%`, background: esGerencia(f.por) ? "var(--text3)" : "var(--accent)", height: 8, borderRadius: 4 }} /></div></td>
            <td><Cifra f={f} clave="ace" area="ope" monto={false} /></td><td><Cifra f={f} clave="con" area="ope" monto={false} /></td><td><Cifra f={f} clave="des" area="ope" monto={false} /></td>
          </tr>)}</tbody></table>}
        <DetallePersona area="ope" />
      </div>

      {(d.correcciones || []).length > 0 && <div className="panel">
        <div className="panel-titulo">Control · pasos deshechos y facturas quitadas</div>
        <table className="table table-compacta"><tbody>{d.correcciones_detalle.map((h, k) => (
          <tr key={k} className="clickable" onClick={() => irA?.("ventas", h.venta_id)}>
            <td className="id-cell">{h.numero}</td><td className="mini">{hora(h.fecha)}</td>
            <td>{h.texto}<div className="mini">Motivo: {h.motivo || "—"}</div></td><td><Quien por={h.por} /></td>
          </tr>))}</tbody></table>
      </div>}

      {/* Todos los números y gráficos de gerencia (antes en Resumen) */}
      <div className="dash-titulo" style={{ margin: "18px 0 8px" }}>Números de gerencia</div>
      <Dashboard notify={notify} irA={irA} esAdmin depto="finanzas" modo="datos" />

      {verCot && <CotizacionProductos id={verCot} notify={notify} onClose={() => setVerCot(null)} onCambio={cargar} />}
      {lic && <DetalleLicitacion codigo={lic} tipo="Proceso" esAdmin notify={notify} onClose={() => setLic(null)} onCotizar={(l) => { setLic(null); irA("licitaciones", l.codigo); }} />}
    </>
  );
}
