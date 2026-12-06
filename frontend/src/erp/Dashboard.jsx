import { useState, useEffect, useCallback } from "react";
import { Estado, Cargando, motivoRechazo, ResolverSolicitud } from "./ui";
import { api, fmt, fecha, nombreCot } from "./lib";
import { AceptarCotizacion } from "./Cotizaciones";
import { PreciosProducto } from "./Catalogo";

const ICONOS = { avisar_cobro: "📅", recordar_cobro: "📞", moroso: "⛔", iva: "🏛", margen: "📉", oportunidad: "📋", cobrar: "💰", comprar: "🛒", recibir: "📦", pagar: "💳", llamar: "📞", aceptar: "✋", confirmar: "✅", facturar: "🧾", despachar: "🚚", entregar: "🏁", respaldo: "📎", factoring: "🏦", bandeja: "📥", alza: "📈", correccion: "✎", oc_pendiente: "📝", doc_venta: "🧾", solicitud: "⏳", respuesta: "💬", revisar: "✅" };
const GRUPOS = [["oportunidad", "Oportunidades"], ["llamar", "Llamar a clientes"], ["facturar", "Facturar"], ["aceptar", "Aceptar ventas"], ["comprar", "Comprar"], ["recibir", "Recibir pedidos"], ["confirmar", "Confirmar ventas"], ["despachar", "Despachar"], ["entregar", "Confirmar entregas"], ["avisar_cobro", "Facturas por vencer"], ["recordar_cobro", "Recordar pagos"], ["moroso", "Morosidad crítica"], ["iva", "IVA"], ["margen", "Margen bajo"], ["cobrar", "Cobrar"], ["pagar", "Pagar"], ["respaldo", "Documentos de entrega"], ["factoring", "Apta para factoring"], ["bandeja", "Documentos por procesar"], ["alza", "Alzas de precio"], ["correccion", "Correcciones"], ["oc_pendiente", "OC del cliente pendiente"], ["solicitud", "Solicitudes por aprobar"], ["respuesta", "Respuestas de gerencia"], ["doc_venta", "Documentos de venta por registrar"], ["revisar", "Ventas por revisar (gerencia)"]];

// Lista de lo que hay que hacer, lo urgente primero
// Alzas de precio una tras otra: historial de precios del producto + «Revisada, siguiente» (o confirmar el precio)
function RevisarAlzas({ rev, setRev, notify, onFin }) {
  const { lista, k, hechas } = rev;
  const t = lista[k];
  const [enviando, setEnviando] = useState(false);
  const [proveedores, setProveedores] = useState([]);
  useEffect(() => { api("/proveedores").then((r) => setProveedores(r || [])).catch(() => {}); }, []);
  // Ficha completa del producto (precio vigente, unidad) para ver el alza en contexto
  const [prod, setProd] = useState(null);
  useEffect(() => { if (!t) return; setProd(null); api(`/productos/${t.producto_id}`).then(setProd).catch(() => setProd({ id: t.producto_id, codigo: t.codigo, nombre: t.texto.replace(/^Alza de precio: /, "") })); }, [t]);
  const ir = (n, extra = 0) => { if (n >= lista.length) { notify(`✓ ${hechas + extra} alza(s) revisada(s)`); onFin(); } else setRev({ lista, k: n, hechas: hechas + extra }); };
  const marcar = async () => {
    setEnviando(true);
    try { await api(`/productos/${t.producto_id}/alza-revisada`, { method: "POST", body: { motivo: t.detalle } }); ir(k + 1, 1); }
    catch (e) { notify(e.message, "danger"); } finally { setEnviando(false); }
  };
  if (!t || !prod || prod.id !== t.producto_id) return null;
  return <PreciosProducto key={t.producto_id + "-" + k} producto={prod} puedeConfirmar proveedores={proveedores}
    notify={notify} onClose={() => (hechas ? onFin() : setRev(null))} onCambio={() => {}}
    aviso={<div className="aviso" style={{ marginBottom: 8 }}><strong>📈 Alza {lista.length > 1 ? `${k + 1} de ${lista.length}` : ""}:</strong> {t.detalle}
      <div className="mini">Revisa el historial: si el precio nuevo está bien, márcala revisada (o confírmalo); si no, cotiza con otro proveedor.</div></div>}
    pie={<>
      {k > 0 && <button className="btn btn-ghost" disabled={enviando} onClick={() => ir(k - 1)}>← Anterior</button>}
      {lista.length > 1 && <button className="btn btn-ghost" disabled={enviando} onClick={() => ir(k + 1)}>Saltar →</button>}
      <button className="btn btn-primary" disabled={enviando} onClick={marcar}>{k + 1 < lista.length ? "✓ Revisada, siguiente" : "✓ Revisada"}</button>
    </>} />;
}

function QueHacer({ tareas, irA, onDescartar, notify, onCambio }) {
  const [todas, setTodas] = useState(false);
  const [tipo, setTipo] = useState(null); // filtro por chip de resumen
  const urgentes = tareas.filter((t) => t.urgencia === 0).length;
  const filtradas = tipo ? tareas.filter((t) => t.tipo === tipo) : tareas;
  const visibles = todas || tipo ? filtradas : filtradas.slice(0, 8);
  const chips = GRUPOS.filter(([g]) => tareas.some((t) => t.tipo === g));
  // Revisión de alzas de precio: una o todas en orden, sin salir del Inicio
  const alzas = tareas.filter((t) => t.tipo === "alza" && t.producto_id);
  const [revision, setRevision] = useState(null); // { lista, k, hechas }
  const revisar = (lista, k = 0) => setRevision({ lista, k, hechas: 0 });
  return (
    <div className="panel que-hacer">
      {revision && <RevisarAlzas rev={revision} setRev={setRevision} notify={notify} onFin={() => { setRevision(null); onCambio?.(); }} />}
      <div className="panel-titulo" style={{ fontSize: 14 }}>
        Pendientes de hoy
        <span className="mini">{tareas.length === 0 ? "" : `${tareas.length} pendiente(s)${urgentes ? ` · ${urgentes} urgente(s)` : ""}`}</span>
      </div>
      {chips.length > 1 && <div className="chips" style={{ marginBottom: 6 }}>
        <button className={`chip ${!tipo ? "activo" : ""}`} onClick={() => setTipo(null)}>Todo<span className="filtro-n">{tareas.length}</span></button>
        {chips.map(([g, n]) => <button key={g} className={`chip ${tipo === g ? "activo" : ""}`} onClick={() => setTipo(tipo === g ? null : g)}>{ICONOS[g]} {n}<span className="filtro-n">{tareas.filter((t) => t.tipo === g).length}</span></button>)}
      </div>}
      {alzas.length > 1 && (tipo === "alza" || !tipo) && <div className="accion-botones" style={{ margin: "4px 0 8px" }}>
        <button className="btn btn-primary btn-sm" onClick={() => revisar(alzas)}>📈 Revisar las {alzas.length} alzas de precio en orden</button>
        <span className="mini">una tras otra: ves su historial de precios y marcas «revisada» o confirmas el precio</span></div>}
      {tareas.length === 0 ? <div className="tarea-vacia">✓ Todo al día. No hay nada pendiente.</div> : (
        <div className="tareas">
          {visibles.map((t, k) => (
            <div key={k} className={`tarea ${t.urgencia === 0 ? "urgente" : ""}`}>
              <span className="tarea-icono">{ICONOS[t.tipo] || "•"}</span>
              <div className="tarea-texto">
                <div>{t.texto}</div>
                {t.detalle && <div className="mini">{t.detalle}</div>}
                {t.extra?.length > 0 && <div className="mini" style={{ color: "var(--accent)" }}>También: {t.extra.join(" · ")}</div>}
              </div>
              {t.monto_label && <div className={`tarea-monto ${t.monto ? "" : "sin"}`}>{t.monto ? fmt(t.monto) : "monto no informado"}</div>}
              <div className="tarea-acciones">
                {t.descartar && onDescartar && <button className="btn btn-ghost btn-sm" title="No se va a postular: sale de la lista" onClick={() => onDescartar(t)}>Descartar</button>}
                {t.tipo === "solicitud" && t.solicitud_id && <ResolverSolicitud s={{ id: t.solicitud_id, accion_texto: t.texto.replace(/^Solicitud: /, ""), motivo: t.detalle, solicitado_por: "" }} notify={notify} onHecho={onCambio} />}
                {t.tipo === "alza" && t.producto_id ? <button className="btn btn-ghost btn-sm" onClick={() => revisar([t])}>Revisar precio →</button> : <button className="btn btn-ghost btn-sm" onClick={() => { if (t.tipo === "respuesta" && t.solicitud_id) api(`/solicitudes/${t.solicitud_id}/visto`, { method: "POST" }).catch(() => {}); irA(t.vista, t.id); }}>{t.boton || "Ir"} →</button>}
              </div>
            </div>
          ))}
          {!tipo && tareas.length > 8 && <button className="link" onClick={() => setTodas((v) => !v)}>{todas ? "Ver menos" : `Ver las ${tareas.length - 8} restantes`}</button>}
        </div>
      )}
    </div>
  );
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MESES_LARGO = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const mesLargo = (m) => MESES_LARGO[Number(String(m).split("-")[1]) - 1] || "mes";
const nombreMes = (m) => { const [y, mm] = m.split("-"); return `${MESES[Number(mm) - 1]} ${y.slice(2)}`; };
const compacto = (n) => {
  const v = Math.abs(n);
  if (v >= 1e6) return `$${(n / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (v >= 1e3) return `$${Math.round(n / 1e3)}k`;
  return `$${Math.round(n)}`;
};

// Inicio de Comercial y de Operativo: solo sus tareas y, en Comercial, el total adjudicado (sin información financiera)
export function InicioDepto({ depto, notify, irA }) {
  const [data, setData] = useState(null);
  const [aceptar, setAceptar] = useState(null);
  const [revisando, setRevisando] = useState(null); // avance de la revisión de Mercado Público
  // Revisar Mercado Público ahora (además de las revisiones automáticas de las 11:00 y 16:00)
  const actualizarMP = async () => {
    try {
      const r0 = await api("/mercado-publico/sincronizar", { method: "POST" });
      if (r0.reciente) { notify(`Ya se revisó hace ${r0.hace_min} minuto(s): se puede volver a revisar a los 30 minutos`); return; }
      const { id } = r0;
      setRevisando({ paso: "Conectando con Mercado Público..." });
      for (;;) {
        await new Promise((r) => setTimeout(r, 2500));
        const t = await api(`/mercado-publico/trabajo/${id}`);
        if (t.estado === "listo") { notify(`✓ Mercado Público revisado: ${t.resumen?.nuevas || 0} proceso(s) nuevo(s)`); break; }
        if (t.estado === "error") { notify(t.error, "danger"); break; }
        setRevisando(t);
      }
      setRevisando(null);
      setData(await api(`/dashboard?meses=3&area=${depto}&fresco=1`));
    } catch (e) { notify(e.message, "danger"); setRevisando(null); }
  };
  const cargar = useCallback(async () => {
    try { setData(await api(`/dashboard?meses=3&area=${depto}`)); } catch (e) { notify(e.message, "danger"); }
  }, [notify, depto]);
  useEffect(() => { cargar(); const t = setInterval(cargar, 5 * 60 * 1000); return () => clearInterval(t); }, [cargar]); // se actualiza cada 5 minutos
  const descartar = async (t) => {
    try {
      await api(`/mercado-publico/licitaciones/${encodeURIComponent(t.descartar)}`, { method: "PUT", body: { estado_interno: "descartada" } });
      setData((d) => ({ ...d, tareas: d.tareas.filter((x) => x !== t) }));
      notify(`Oportunidad ${t.descartar} descartada`);
    } catch (e) { notify(e.message, "danger"); }
  };
  const abrirAceptar = async (c) => { try { setAceptar(await api(`/cotizaciones/${c.id}`)); } catch (e) { notify(e.message, "danger"); } };
  const rechazar = async (c) => {
    const motivo = await motivoRechazo(nombreCot(c));
    if (motivo === null) return;
    try {
      await api(`/cotizaciones/${c.id}/estado`, { method: "POST", body: { estado: "rechazada", motivo } });
      setData((d) => ({ ...d, enviadas: d.enviadas.filter((x) => x.id !== c.id) }));
      notify(`${nombreCot(c)} marcada como rechazada`);
    } catch (e) { notify(e.message, "danger"); }
  };
  if (!data) return <Cargando />;
  // Una oportunidad cuyo cierre ya pasó deja de ser tarea (se informa abajo como cerrada)
  // En Comercial las facturas por emitir van en su propio recuadro destacado (arriba), no en la lista de tareas
  const tareas = (data.tareas || []).filter((t) => t.depto === depto && !(t.cierre && new Date(t.cierre) < new Date()) && !(depto === "comercial" && t.tipo === "facturar"));
  const porFacturar = data.por_facturar || [];
  const adj = data.adjudicado;
  const f = data.flujo || {};
  const tarjeta = (titulo, r) => (
    <div className="panel adjudicado">
      <div className="panel-titulo">{titulo} <span className="mini">(con IVA)</span></div>
      <div className="adj-fila"><span className="estado estado-ok">Kenott</span><strong>{fmt(r.kenott.total)}</strong><span className="mini">{r.kenott.cantidad} venta(s)</span></div>
      <div className="adj-fila"><span className="estado estado-info">Tactics</span><strong>{fmt(r.tactics.total)}</strong><span className="mini">{r.tactics.cantidad} venta(s)</span></div>
      <div className="adj-fila adj-total"><span>Total ambas</span><strong>{fmt(r.ambas.total)}</strong><span className="mini">{r.ambas.cantidad} venta(s)</span></div>
    </div>
  );
  return (
    <>
      {depto === "comercial" && (
        <div className="toolbar" style={{ marginBottom: 8, justifyContent: "flex-end" }}>
          <span className="mini">{revisando ? <><span className="spinner"></span>{revisando.paso}</> : `Mercado Público: ${data.licitaciones?.ultima_revision ? `revisado ${new Date(data.licitaciones.ultima_revision).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : "aún sin revisar"} · se revisa solo a las 11:00 y 16:00`}</span>
          <button className="btn btn-ghost btn-sm" disabled={!!revisando} onClick={actualizarMP}>↻ Actualizar ahora</button>
        </div>
      )}
      {depto === "comercial" && (porFacturar.length ? (
        <div className="panel facturas-pendientes">
          <div className="panel-titulo" style={{ fontSize: 14 }}>🧾 Facturas por emitir <span className="mini">· {porFacturar.length} venta(s) · {fmt(porFacturar.reduce((s, v) => s + v.falta, 0))} con IVA · prioridad: que no se pierdan</span></div>
          <table className="table table-compacta">
            <tbody>{porFacturar.map((v) => (
              <tr key={v.id}>
                <td><strong>{v.numero}</strong> · {v.cliente || "Sin cliente"}<div className="mini">{v.oc ? `OC ${v.oc} · ` : ""}{v.etapa === "lista" ? "productos listos" : v.etapa === "despachada" ? "ya despachada" : "ya entregada"}{v.parcial ? " · factura parcial" : ""}</div></td>
                <td className="price-cell" style={{ fontWeight: 700, fontSize: 14 }}>{fmt(v.falta)}</td>
                <td style={{ textAlign: "right" }}><button className="btn btn-primary btn-sm" onClick={() => irA("facturacion", v.id)}>Facturar →</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <div className="mini" style={{ marginBottom: 10, color: "var(--success)" }}>✓ Sin facturas pendientes</div>)}
      <QueHacer tareas={tareas} irA={irA} notify={notify} onCambio={cargar} onDescartar={depto === "comercial" ? descartar : null} />
      {depto === "comercial" && (
        <div className="inicio-dos" style={{ marginBottom: 14 }}>
          <div className="panel">
            <div className="panel-titulo">Cerraron sin postular (últimos 3 días) <span className="mini">· solo registro</span></div>
            {!(data.mp_cerradas?.length) ? <div className="mini">// ninguno</div> : (
              <table className="table table-compacta">
                <tbody>{data.mp_cerradas.slice(0, 10).map((l) => (
                  <tr key={l.codigo} className="clickable" onClick={() => irA("licitaciones", l.codigo)}>
                    <td>{l.nombre}<div className="mini">{l.codigo} · {l.organismo} · cerró {new Date(l.fecha_cierre).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</div></td>
                    <td className="price-cell">{l.monto_estimado ? fmt(l.monto_estimado) : ""}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            {data.mp_cerradas?.length > 10 && <div className="mini">y {data.mp_cerradas.length - 10} más</div>}
          </div>
          <div className="panel">
            <div className="panel-titulo">Enviadas: REVISAR <span className="mini">· {data.enviadas?.length || 0} sin respuesta · marca cómo terminó cada una</span></div>
            {!(data.enviadas?.length) ? <div className="mini">// no hay cotizaciones enviadas pendientes</div> : (
              <table className="table table-compacta">
                <tbody>{data.enviadas.slice(0, 8).map((c) => (
                  <tr key={c.id}>
                    <td>{c.cliente || "Sin cliente"}<div className="mini">{nombreCot(c)}{c.id_solicitud ? ` · ${c.id_solicitud}` : ""} · enviada {fecha(c.fecha)}{c.por ? ` · ${c.por}` : ""}</div></td>
                    <td className="price-cell">{fmt(c.total)}</td>
                    <td><div className="tarea-acciones">
                      <button className="btn btn-success btn-sm" onClick={() => abrirAceptar(c)}>Aceptada</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => rechazar(c)}>Rechazada</button>
                    </div></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            {data.enviadas?.length > 8 && <button className="link" onClick={() => irA("cotizaciones", "enviadas")}>Ver las {data.enviadas.length} en Cotizaciones → Enviadas</button>}
          </div>
        </div>
      )}
      {depto === "comercial" && data.postuladas && (() => {
        const p = data.postuladas, m = p.mes;
        const emp = { kenott: "Kenott", tactics: "Tactics", ambas: "Kenott y Tactics" };
        return (
          <div className="panel" style={{ marginBottom: 14 }}>
            <div className="panel-titulo">Postuladas: SEGUIMIENTO <span className="mini">· confirmadas en Mercado Público (las solo cotizadas no cuentan)</span></div>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 18, margin: "6px 0" }}>
              <span>En {mesLargo(data.mes_actual.mes)}: <strong>{m.cantidad}</strong> postulada(s) <span className="mini">(Kenott {m.kenott} · Tactics {m.tactics})</span></span>
              <span>Monto ofertado: <strong>{fmt(m.monto)}</strong></span>
              <span className="estado estado-ok">{m.ganadas} ganada(s)</span>
              <span className="estado estado-neutral">{m.perdidas} perdida(s)</span>
              <span className="estado estado-info">{m.esperando} esperando resultado</span>
            </div>
            {!p.esperando.length ? <div className="mini" style={{ marginTop: 8 }}>// ninguna postulada esperando resultado</div> : (
              <table className="table table-compacta" style={{ marginTop: 8 }}>
                <tbody>{p.esperando.slice(0, 10).map((l) => (
                  <tr key={l.codigo} className="clickable" onClick={() => irA("licitaciones", l.codigo)}>
                    <td>{l.nombre}<div className="mini">{l.codigo} · {l.organismo} · {emp[l.empresa] || "—"} · postulada {l.postulada_en ? fecha(l.postulada_en) : "—"}{l.por ? ` por ${l.por}` : ""}{l.cot_numero ? ` · N${l.cot_numero}` : " · sin cotización en el sistema"}{l.cierre ? ` · ${new Date(l.cierre) < new Date() ? "cerró" : "cierra"} ${fecha(l.cierre)}` : ""}</div></td>
                    <td className="price-cell">{l.total ? fmt(l.total) : ""}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            {p.total_esperando > 10 && <button className="link" onClick={() => irA("licitaciones")}>y {p.total_esperando - 10} más en Licitaciones → Postuladas</button>}
            <div className="mini" style={{ marginTop: 6 }}>El resultado se marca en "Enviadas: REVISAR" (Aceptada / Rechazada) sobre su cotización.</div>
          </div>
        );
      })()}
      {aceptar && <AceptarCotizacion cot={aceptar} notify={notify} onClose={() => setAceptar(null)}
        onHecho={(venta) => { setAceptar(null); setData((d) => ({ ...d, enviadas: d.enviadas.filter((x) => x.id !== aceptar.id) })); irA("ventas", venta.id); }} />}
      {depto === "comercial" && (
        <div className="kpis">
          <Kpi label="Por facturar" valor={f.por_facturar ?? 0} sub="productos listos, sin factura completa" onClick={() => irA("facturacion")} />
          <Kpi label="En compra" valor={(f.por_aceptar ?? 0) + (f.por_comprar ?? 0)} sub="Operativo las está gestionando" onClick={() => irA("ventas")} />
        </div>
      )}
      {depto === "comercial" && adj && (
        <div className="dash-grid">
          {tarjeta(`Adjudicado esta semana (desde el ${new Date(`${adj.desde_semana}T12:00:00`).toLocaleDateString("es-CL", { day: "2-digit", month: "2-digit" })})`, adj.semana)}
          {tarjeta(`Adjudicado en ${mesLargo(data.mes_actual.mes)}`, adj.mes)}
        </div>
      )}
      {depto === "operativo" && (
        <div className="kpis">
          <Kpi label="Ventas por aceptar" valor={f.por_aceptar ?? 0} sub="nuevas, registradas por Comercial" onClick={() => irA("ventas")} />
          <Kpi label="Ventas por comprar" valor={f.por_comprar ?? 0} sub="sin órdenes de compra" onClick={() => irA("ventas")} />
          <Kpi label="Por confirmar" valor={f.por_confirmar ?? 0} sub="llegó todo: confirmar para facturar" onClick={() => irA("ventas")} />
          <Kpi label="Por despachar" valor={f.por_despachar ?? 0} sub="productos listos" onClick={() => irA("despachos")} />
        </div>
      )}
    </>
  );
}

export default function Dashboard({ notify, irA, esAdmin, depto }) {
  const [data, setData] = useState(null);
  const [meses, setMeses] = useState(6);

  const [verMasGuardado, setVerMas] = useState(() => { try { return localStorage.getItem("inicio_ver_mas") === "1"; } catch { return false; } });
  const verMas = depto === "finanzas" || verMasGuardado; // en Finanzas se ve todo
  const cambiarVerMas = () => setVerMas((v) => { try { localStorage.setItem("inicio_ver_mas", v ? "0" : "1"); } catch { /* */ } return !v; });
  const cargar = useCallback(async () => {
    try { setData(await api(`/dashboard?meses=${meses}`)); }
    catch (e) { notify(e.message, "danger"); }
  }, [meses, notify]);
  useEffect(() => { cargar(); }, [cargar]);

  if (!data) return <Cargando />;
  const { mes_actual: m, cuentas_por_cobrar: cxc, cuentas_por_pagar: cxp, caja, catalogo, cotizaciones, por_comprar: porComprar, por_seguir: porSeguir, licitaciones: lic } = data;

  return (
    <>
      <QueHacer tareas={(data.tareas || []).filter((t) => !depto || t.depto === depto)} irA={irA} notify={notify} onCambio={cargar} />

      <div className="kpis">
        <Kpi label={`Ventas de ${mesLargo(m.mes)} (neto)`} valor={fmt(m.ventas)} sub={`${m.cantidad} venta(s)`} acento onClick={() => irA("ventas")} />
        {esAdmin && <Kpi label={`Ganancia de ${mesLargo(m.mes)}`} valor={fmt(m.utilidad)} sub={`margen ${fmt(m.margen)} (${m.margen_pct}%) − gastos ${fmt(m.gastos)} netos${m.estimadas ? ` · ${m.estimadas} venta(s) con costo estimado (aún sin compra completa)` : " · costo real de compras"}`} alerta={m.utilidad < 0} />}
        <Kpi label="Nos deben (por cobrar)" valor={fmt(cxc.total)} sub={cxc.vencido > 0 ? `⚠ ${fmt(cxc.vencido)} ya vencido` : `${cxc.documentos} venta(s) por cobrar`} alerta={cxc.vencido > 0} onClick={() => irA("ventas")} />
        {esAdmin && <Kpi label="Debemos (por pagar)" valor={fmt(cxp.total)} sub={cxp.vencido > 0 ? `⚠ ${fmt(cxp.vencido)} ya vencido` : `${cxp.documentos} compra(s) por pagar`} alerta={cxp.vencido > 0} onClick={() => irA("por-pagar")} />}
      </div>

      {esAdmin && data.desvios_costo?.length > 0 && <DesviosCosto lista={data.desvios_costo} irA={irA} />}

      {depto !== "finanzas" && <div style={{ display: "flex", justifyContent: "center", margin: "4px 0 16px" }}>
        <button className="btn btn-ghost" onClick={cambiarVerMas}>{verMas ? "▲ Ocultar números y gráficos" : "▼ Ver todos los números y gráficos"}</button>
      </div>}

      {verMas && <>
      <div className="toolbar" style={{ justifyContent: "space-between" }}>
        <div className="dash-titulo">Resumen · {nombreMes(m.mes)}</div>
        <div style={{ display: "flex", gap: 8 }}>
          <select className="filter-select" value={meses} onChange={(e) => setMeses(Number(e.target.value))}>
            {[3, 6, 12].map((n) => <option key={n} value={n}>Últimos {n} meses</option>)}
          </select>
          <button className="btn btn-ghost" onClick={cargar}>↻</button>
        </div>
      </div>
      <div className="kpis">
        {esAdmin && <Kpi label={`Margen de ${mesLargo(m.mes)}`} valor={fmt(m.margen)} sub={`${m.margen_pct}% sobre ventas`} />}
        <Kpi label="Cotizaciones abiertas" valor={fmt(cotizaciones.monto_abierto)} sub={`${cotizaciones.abiertas} por responder · neto`} onClick={() => irA("cotizaciones")} />
        <Kpi label="Oportunidades nuevas" valor={lic.nuevas} sub={lic.ultima_revision ? `revisado ${new Date(lic.ultima_revision).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : "aún sin revisar"} onClick={() => irA("licitaciones")} />
        <Kpi label="Clientes por llamar" valor={porSeguir.cantidad} sub="cotizaciones sin respuesta" onClick={() => irA("cotizaciones-seguir")} />
        {esAdmin && <Kpi label="Ventas por comprar" valor={porComprar.cantidad} sub="sin órdenes de compra" onClick={() => irA("ventas")} />}
        {esAdmin && <Kpi label={`Caja de ${mesLargo(m.mes)}`} valor={fmt(caja.neto)} sub={`+${fmt(caja.cobros)} / −${fmt(caja.pagos)}`} />}
        <Kpi label="Catálogo" valor={catalogo.productos.toLocaleString("es-CL")} sub={`${catalogo.sin_precio} sin precio · ${catalogo.con_aviso} por revisar · ${catalogo.antiguos} precios de +${catalogo.meses_antiguo} meses`} onClick={() => irA("catalogo")} />
      </div>

      <div className="panel">
        <div className="panel-titulo">{esAdmin ? "Ventas vs. compras por mes (neto, sin IVA)" : "Ventas por mes (neto, sin IVA)"}</div>
        <GraficoMeses serie={data.serie} conCompras={esAdmin} />
      </div>

      <div className="dash-grid">
        {lic.nuevas > 0 && (
          <div className="panel">
            <div className="panel-titulo">
              Mercado Público: nuevas <span className="mini">({lic.nuevas} sin revisar · Compra Ágil y licitaciones · se buscan cada tarde a las 18:00)</span>
              <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => irA("licitaciones")}>Ver todas →</button>
            </div>
            <table className="table table-compacta">
              <thead><tr><th className="col-desc">Proceso</th><th>Organismo</th><th>Cierra</th><th>Monto</th></tr></thead>
              <tbody>
                {lic.detalle.map((l) => (
                  <tr key={l.codigo} className="clickable" onClick={() => irA("licitaciones")}>
                    <td>{l.prioridad && <span title="Organismo prioritario">★ </span>}{l.nombre}<div className="mini">{l.fuente === "compra_agil" ? "Compra Ágil" : "Licitación"} · {l.codigo}{l.productos ? ` · ${l.productos} productos` : ""}{l.relevancia != null ? ` · calce ${l.relevancia}%` : ""}</div></td>
                    <td className="mini">{l.organismo || "—"}</td>
                    <td className="mini">{l.cierre ? new Date(l.cierre).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"}</td>
                    <td className="price-cell">{l.monto ? fmt(l.monto) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="panel">
          <div className="panel-titulo">
            Clientes por llamar <span className="mini">({porSeguir.cantidad} cotizaciones sin respuesta)</span>
            <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => irA("cotizaciones-seguir")}>Ver todas →</button>
          </div>
          {porSeguir.detalle.length === 0 ? <div className="mini">✓ No hay seguimientos pendientes</div> : (
            <table className="table table-compacta">
              <thead><tr><th>N°</th><th>Cliente</th><th>Enviada</th><th>Último contacto</th><th>Neto</th></tr></thead>
              <tbody>
                {porSeguir.detalle.map((c) => (
                  <tr key={c.id} className="clickable" onClick={() => irA("cotizaciones-seguir")}>
                    <td className="id-cell">{nombreCot(c)}{c.id_solicitud && <div className="id-solicitud">ID {c.id_solicitud}</div>}</td><td>{c.cliente || "—"}<div className="mini">{c.nombre}</div></td>
                    <td className="mini">{fecha(c.fecha)}</td><td className="mini">{c.ultimo_contacto ? fecha(c.ultimo_contacto) : "nunca"}</td>
                    <td className="price-cell">{fmt(c.neto)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {esAdmin && (
          <div className="panel">
            <div className="panel-titulo">Ventas por comprar <span className="mini">({porComprar.cantidad} sin órdenes de compra)</span></div>
            {porComprar.detalle.length === 0 ? <div className="mini">✓ Todas las ventas tienen sus órdenes de compra</div> : (
              <table className="table table-compacta">
                <thead><tr><th>Venta</th><th>Cliente</th><th>Fecha</th><th>Neto</th></tr></thead>
                <tbody>
                  {porComprar.detalle.map((v) => (
                    <tr key={v.id} className="clickable" onClick={() => irA("ventas", v.id)}>
                      <td className="id-cell">{v.numero}</td><td>{v.cliente || "—"}</td><td className="mini">{fecha(v.fecha)}</td><td className="price-cell">{fmt(v.neto)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        <div className="panel">
          <div className="panel-titulo">Cuentas por cobrar</div>
          {cxc.detalle.length === 0 ? <div className="mini">✓ Nada pendiente de cobro</div> : (
            <table className="table table-compacta">
              <thead><tr><th>Venta</th><th>Cliente</th><th>Vence</th><th>Saldo</th></tr></thead>
              <tbody>
                {cxc.detalle.map((v) => (
                  <tr key={v.id}>
                    <td className="id-cell">{v.numero}</td>
                    <td>{v.nombre || "—"}</td>
                    <td className={`mini ${v.vencida ? "stock-low" : ""}`}>{fecha(v.vence)}{v.vencida ? " ⚠" : ""}</td>
                    <td className="price-cell">{fmt(v.saldo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="panel">
          <div className="panel-titulo">Productos más vendidos <span className="mini">(período)</span></div>
          {data.top_productos.length === 0 ? <div className="mini">Aún no hay ventas en el período</div> : (
            <table className="table table-compacta">
              <thead><tr><th>Producto</th><th>Cant.</th><th>Venta</th>{esAdmin && <th>Margen</th>}</tr></thead>
              <tbody>
                {data.top_productos.map((p) => (
                  <tr key={p.producto_id}>
                    <td>{p.nombre}</td>
                    <td className="mini">{p.cantidad}</td>
                    <td className="price-cell">{fmt(p.venta)}</td>
                    {esAdmin && <td className="price-cell compra">{fmt(p.margen)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="panel">
          <div className="panel-titulo">Cotizaciones <span className="mini">(período, montos netos)</span></div>
          <div className="cot-kpis">
            <div><div className="stat-label">Emitidas</div><div className="stat-value">{cotizaciones.emitidas}</div><div className="mini">{fmt(cotizaciones.monto_emitido)}</div></div>
            <div><div className="stat-label">Ganadas</div><div className="stat-value" style={{ color: "var(--success)" }}>{cotizaciones.ganadas}</div><div className="mini">{fmt(cotizaciones.monto_ganado)}</div></div>
            <div><div className="stat-label">Tasa de cierre</div><div className="stat-value">{cotizaciones.conversion}%</div><div className="mini">de las cerradas</div></div>
            <div><div className="stat-label">Rechazadas</div><div className="stat-value">{cotizaciones.rechazadas}</div><div className="mini">{fmt(cotizaciones.monto_rechazado)}</div></div>
            <div><div className="stat-label">Vencidas</div><div className="stat-value">{cotizaciones.vencidas}</div><div className="mini">{fmt(cotizaciones.monto_vencido)}</div></div>
            <div><div className="stat-label">Abiertas</div><div className="stat-value accent">{cotizaciones.abiertas}</div><div className="mini">{fmt(cotizaciones.monto_abierto)}</div></div>
          </div>
          <div className="panel-titulo" style={{ marginTop: 14 }}>Últimas ventas</div>
          {data.ultimas_ventas.length === 0 ? <div className="mini">Sin ventas</div> : (
            <table className="table table-compacta">
              <tbody>
                {data.ultimas_ventas.map((v) => (
                  <tr key={v.id}>
                    <td className="id-cell">{v.numero}</td>
                    <td>{v.cliente || "—"}</td>
                    <td className="price-cell">{fmt(v.total)}</td>
                    <td><Estado valor={v.estado_pago} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      </>}
    </>
  );
}

function Kpi({ label, valor, sub, acento, alerta, onClick }) {
  return (
    <div className={`stat-card ${onClick ? "clickable" : ""}`} onClick={onClick}>
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${acento ? "accent" : ""}`} style={{ fontSize: 18 }}>{valor}</div>
      {sub && <div className={`mini ${alerta ? "stock-low" : ""}`} style={{ marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

// Barras agrupadas: ventas (azul) y compras (naranja), un solo eje en CLP.
function GraficoMeses({ serie, conCompras = true }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...serie.flatMap((s) => [s.ventas, conCompras ? s.compras : 0]));
  const sinDatos = serie.every((s) => !s.ventas && !(conCompras && s.compras));

  return (
    <div className="grafico">
      <div className="leyenda">
        <span><i style={{ background: "var(--serie-1)" }} />Ventas</span>
        {conCompras && <span><i style={{ background: "var(--serie-2)" }} />Compras recibidas</span>}
      </div>
      <div className="grafico-area">
        <div className="grafico-eje">
          {[[1, max], [0.5, max / 2], [0, 0]].map(([f, v]) => (
            <span key={f} style={{ bottom: `calc(22px + (100% - 22px) * ${f})` }}>{compacto(v)}</span>
          ))}
        </div>
        <div className="grafico-barras">
          <div className="grid-capa">
            {[0, 50, 100].map((p) => <div key={p} className={`grid-line ${p === 0 ? "base" : ""}`} style={{ bottom: `${p}%` }} />)}
          </div>
          {serie.map((s, i) => (
            <div key={s.mes} className="grupo" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(hover === i ? null : i)}>
              <div className="barras-par">
                <div className="barra" style={{ height: `${(s.ventas / max) * 100}%`, background: "var(--serie-1)" }} />
                {conCompras && <div className="barra" style={{ height: `${(s.compras / max) * 100}%`, background: "var(--serie-2)" }} />}
              </div>
              <div className="grupo-label">{nombreMes(s.mes)}</div>
              {hover === i && (
                <div className={`tooltip ${i > serie.length / 2 ? "izq" : ""}`}>
                  <strong>{nombreMes(s.mes)}</strong>
                  <div><i style={{ background: "var(--serie-1)" }} />Ventas {fmt(s.ventas)}</div>
                  {conCompras && <div><i style={{ background: "var(--serie-2)" }} />Compras {fmt(s.compras)}</div>}
                  {conCompras && <div className="mini">Margen {fmt(s.margen)} · gastos {fmt(s.gastos)}</div>}
                  {conCompras && <div className="mini">Utilidad {fmt(s.utilidad)}</div>}
                  <div className="mini">{s.cantidad} ventas</div>
                </div>
              )}
            </div>
          ))}
          {sinDatos && <div className="grafico-vacio">Sin movimientos en el período</div>}
        </div>
      </div>
    </div>
  );
}

// Control: ventas con material comprado donde el costo real se alejó del cotizado (más de 5% o $5.000)
function DesviosCosto({ lista, irA }) {
  const [abierto, setAbierto] = useState(false);
  return <div className="panel" style={{ marginBottom: 12 }}>
    <button className="link" onClick={() => setAbierto(!abierto)}>{abierto ? "▾" : "▸"} Cotizado vs real: {lista.length} venta(s) con diferencia de costo</button>
    {abierto && <table className="table table-compacta" style={{ marginTop: 6 }}>
      <thead><tr><th>Venta</th><th>Cliente</th><th>Costo cotizado</th><th>Costo real</th><th>Diferencia</th></tr></thead>
      <tbody>{lista.map((d) => <tr key={d.id} className="clickable" onClick={() => irA("ventas", d.id)}>
        <td className="id-cell">{d.numero}</td><td className="mini">{d.cliente || "—"}</td>
        <td className="price-cell">{fmt(d.cotizado)}</td><td className="price-cell">{fmt(d.real)}</td>
        <td className="price-cell" style={{ color: d.diferencia > 0 ? "var(--danger)" : "var(--success)" }}>{d.diferencia > 0 ? "▲ " : "▼ "}{fmt(Math.abs(d.diferencia))}</td>
      </tr>)}</tbody>
    </table>}
    {abierto && <div className="mini" style={{ marginTop: 4 }}>Costo real = compras recibidas − notas de crédito + gastos de la venta (neto, sin IVA). Rojo: costó más que lo cotizado.</div>}
  </div>;
}
