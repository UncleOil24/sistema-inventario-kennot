import { Fragment, useState, useEffect, useCallback } from "react";
import { Estado, Cargando, motivoRechazo, ResolverSolicitud, BotonComercial, pedirTexto, pedirAComercial, PanelCalido, CabCalida } from "./ui";
import { api, fmt, fecha, nombreCot, fichaMP } from "./lib";
import { AceptarCotizacion } from "./Cotizaciones";
import RevisionPrecios from "./RevisionPrecios";
import { DetalleOrden } from "./Compras";
import EmbudoCotizaciones from "./Embudo";
import ResumenVentas, { PERIODOS_INICIO } from "./ResumenVentas";

const ICONOS = { avisar_cobro: "📅", recordar_cobro: "📞", moroso: "⛔", iva: "🏛", margen: "📉", oportunidad: "📋", cobrar: "💰", comprar: "🛒", recibir: "📦", pagar: "💳", llamar: "📞", aceptar: "✋", confirmar: "✅", facturar: "🧾", despachar: "🚚", entregar: "🏁", respaldo: "📎", factoring: "🏦", bandeja: "📥", alza: "📈", correccion: "✎", oc_pendiente: "📝", doc_venta: "🧾", solicitud: "⏳", respuesta: "💬", revisar: "✅", encargo: "📌", encargo_hecho: "📬", licitacion: "📑" };
const GRUPOS = [["oportunidad", "Oportunidades"], ["llamar", "Llamar a clientes"], ["facturar", "Facturar"], ["aceptar", "Aceptar ventas"], ["comprar", "Comprar"], ["recibir", "Recibir pedidos"], ["confirmar", "Confirmar ventas"], ["despachar", "Despachar"], ["entregar", "Confirmar entregas"], ["avisar_cobro", "Facturas por vencer"], ["recordar_cobro", "Recordar pagos"], ["moroso", "Morosidad crítica"], ["iva", "IVA"], ["margen", "Margen bajo"], ["cobrar", "Cobrar"], ["pagar", "Pagar"], ["respaldo", "Documentos de entrega"], ["factoring", "Apta para factoring"], ["bandeja", "Documentos por procesar"], ["alza", "Precios por revisar"], ["correccion", "Correcciones"], ["oc_pendiente", "OC del cliente pendiente"], ["solicitud", "Solicitudes por aprobar"], ["respuesta", "Respuestas de gerencia"], ["doc_venta", "Documentos de venta por registrar"], ["revisar", "Ventas por revisar (gerencia)"]];

// Lista de lo que hay que hacer, lo urgente primero
function QueHacer({ tareas, irA, onDescartar, notify, onCambio }) {
  const [tipo, setTipo] = useState(null); // filtro por chip de resumen
  const [abiertos, setAbiertos] = useState(new Set()); // tipos desplegados ("y N más")
  const [precios, setPrecios] = useState(false);
  const urgentes = tareas.filter((t) => t.urgencia === 0).length;
  const filtradas = tipo ? tareas.filter((t) => t.tipo === tipo) : tareas;
  const chips = GRUPOS.filter(([g]) => tareas.some((t) => t.tipo === g));
  // Compacto: de cada tipo se ven 3; el resto se despliega con «y N más». Así se ven todos los tipos sin bajar.
  const POR_TIPO = 3;
  const orden = [];
  const porTipo = new Map();
  for (const t of filtradas) { if (!porTipo.has(t.tipo)) { porTipo.set(t.tipo, []); orden.push(t.tipo); } porTipo.get(t.tipo).push(t); }
  const fila = (t, k) => (
    <div key={`${t.tipo}-${k}`} className={`tarea ${t.urgencia === 0 ? "urgente" : ""}`}>
      <span className="tarea-icono">{ICONOS[t.tipo] || "•"}</span>
      <div className="tarea-texto">
        <div>{t.texto}</div>
        {t.detalle && <div className="mini">{t.detalle}</div>}
        {t.extra?.length > 0 && <div className="mini" style={{ color: "var(--accent)" }}>También: {t.extra.join(" · ")}</div>}
      </div>
      {t.monto_label && <div className={`tarea-monto ${t.monto ? "" : "sin"}`}>{t.monto ? fmt(t.monto) : "monto no informado"}</div>}
      <div className="tarea-acciones">
        {t.descartar && onDescartar && <button className="btn btn-ghost btn-sm" title="No se va a postular: sale de la lista" onClick={() => onDescartar(t)}>Descartar</button>}
        {t.tipo === "solicitud" && t.solicitud_id && t.boton !== "Revisar en la venta" && <ResolverSolicitud s={{ id: t.solicitud_id, accion_texto: t.texto.replace(/^Solicitud: /, ""), motivo: t.detalle, solicitado_por: "" }} notify={notify} onHecho={onCambio} />}
        {t.tipo === "encargo" && <button className="btn btn-primary btn-sm" onClick={async () => {
          const r = await pedirTexto("¿Qué hiciste? (le llega a gerencia)", { titulo: "📌 Listo", boton: "Enviar a gerencia", sugerencias: ["Listo, revisado", "Ya la marqué en el sistema", "Hablé con el cliente"], placeholder: "ej. el cliente paga el viernes" });
          if (r == null) return;
          try { await api(`/encargos/${t.encargo_id}/hecho`, { method: "POST", body: { respuesta: r } }); notify("✓ Gerencia recibió tu respuesta"); onCambio?.(); } catch (e) { notify(e.message, "danger"); }
        }}>✓ Listo</button>}
        {t.tipo === "encargo_hecho" && <button className="btn btn-ghost btn-sm" title="Ya lo vi: sale de la lista" onClick={async () => { try { await api(`/encargos/${t.encargo_id}/visto`, { method: "POST" }); onCambio?.(); } catch (e) { notify(e.message, "danger"); } }}>✓ Visto</button>}
        {t.tipo === "encargo" && !t.vista ? null : t.precios ? <button className="btn btn-primary btn-sm" onClick={() => setPrecios(true)}>{t.boton || "Revisar lista"} →</button>
          : <button className="btn btn-ghost btn-sm" onClick={() => { if (t.tipo === "respuesta" && t.solicitud_id) api(`/solicitudes/${t.solicitud_id}/visto`, { method: "POST" }).catch(() => {}); if (t.tipo === "encargo_hecho") api(`/encargos/${t.encargo_id}/visto`, { method: "POST" }).catch(() => {}); irA(t.vista, t.id); }}>{t.boton || "Ir"} →</button>}
      </div>
    </div>
  );
  return (
    <div className="panel que-hacer">
      {precios && <RevisionPrecios notify={notify} onClose={() => { setPrecios(false); onCambio?.(); }} />}
      <div className="panel-titulo" style={{ fontSize: 14 }}>
        Pendientes de hoy
        <span className="mini">{tareas.length === 0 ? "" : `${tareas.length} pendiente(s)${urgentes ? ` · ${urgentes} urgente(s)` : ""}`}</span>
      </div>
      {chips.length > 1 && <div className="chips" style={{ marginBottom: 6 }}>
        <button className={`chip ${!tipo ? "activo" : ""}`} onClick={() => setTipo(null)}>Todo<span className="filtro-n">{tareas.length}</span></button>
        {chips.map(([g, n]) => <button key={g} className={`chip ${tipo === g ? "activo" : ""}`} onClick={() => setTipo(tipo === g ? null : g)}>{ICONOS[g]} {n}<span className="filtro-n">{tareas.filter((t) => t.tipo === g).length}</span></button>)}
      </div>}
      {tareas.length === 0 ? <div className="tarea-vacia">✓ Todo al día. No hay nada pendiente.</div> : (
        <div className="tareas">
          {orden.map((g) => {
            const xs = porTipo.get(g);
            const ver = tipo || abiertos.has(g) ? xs : xs.slice(0, POR_TIPO);
            return <Fragment key={g}>
              {ver.map(fila)}
              {xs.length > POR_TIPO && !tipo && <button className="link mini tarea-mas" onClick={() => setAbiertos((s) => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; })}>
                {abiertos.has(g) ? "▴ ver menos" : `y ${xs.length - POR_TIPO} más de «${(GRUPOS.find(([x]) => x === g) || [g, g])[1]}» ▾`}</button>}
            </Fragment>;
          })}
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
      {depto === "comercial" && <EmbudoCotizaciones notify={notify} irA={irA} sinAviso />}
      {depto === "comercial" && (() => {
        const hora = (d) => new Date(d).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        const Emp = ({ e }) => e ? <span className={`estado ${e === "tactics" ? "estado-info" : "estado-ok"}`}>{e === "tactics" ? "Tactics" : e === "ambas" ? "Kenott y Tactics" : "Kenott"}</span> : null;
        const quien = (x) => String(x || "").replace(/ \(.*\)$/, "");
        const cerradas = data.mp_cerradas || [], env = data.enviadas || [];
        const p = data.postuladas, m = p?.mes;
        return <>
          <div className="inicio-dos" style={{ marginBottom: 14 }}>
            <PanelCalido icono="📨" tono="hacer" numero={env.length} titulo={env.length === 1 ? "cotización enviada sin respuesta" : "cotizaciones enviadas sin respuesta"}
              frase={env.some((c) => c.revisar) ? `⚠ ${env.filter((c) => c.revisar).length} ya cerraron o vencieron (arriba): mira el resultado en el portal y márcalas Ganada o Perdida. Las demás siguen abiertas.` : "Ninguna ha cerrado todavía: cuando cierre el proceso, revisa el resultado y márcala."}
              items={env} vacio="✓ Todas las enviadas tienen su resultado marcado"
              fila={(c) => <div key={c.id} className="calido-fila">
                <div><div className="calido-nom">{c.cliente || "Sin cliente"}</div>
                  <div className="calido-meta"><Emp e={c.empresa} /><span>N° {c.numero}</span>{c.id_solicitud && <span>{c.id_solicitud}</span>}<span>enviada {fecha(c.fecha)}</span>{c.por && <span>· {quien(c.por)}</span>}
                    {c.revisar ? <span className="estado estado-danger">⏰ {c.motivo_revisar}: revisar</span> : c.cierre ? <span className="estado estado-neutral">abierta · cierra {hora(c.cierre)}</span> : null}</div></div>
                <div className="calido-monto">{fmt(c.total)}</div>
                <div className="calido-acc">
                  {c.id_solicitud && <a className="btn btn-ghost btn-sm" href={fichaMP(c.id_solicitud)} target="_blank" rel="noreferrer">Ver en el portal ↗</a>}
                  <button className="btn btn-success btn-sm" onClick={() => abrirAceptar(c)}>✓ Ganada</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => rechazar(c)}>✗ Perdida</button>
                </div>
              </div>}
              pie={env.length > 0 && <button className="link" onClick={() => irA("cotizaciones", "enviadas")}>Ir a Cotizaciones → Enviadas</button>} />
            <PanelCalido icono="🏛" tono="quieto" numero={cerradas.length} titulo="cerraron sin postular"
              frase="Últimos 3 días, solo para tener presente: ya no se puede postular. Revisa si alguno era del rubro."
              items={cerradas} vacio="✓ Ninguno se nos pasó"
              fila={(l) => <div key={l.codigo} className="calido-fila clickable" onClick={() => irA("licitaciones", l.codigo)}>
                <div><div className="calido-nom">{l.nombre}</div>
                  <div className="calido-meta"><span>{l.codigo}</span><span>· {l.organismo}</span><span>· cerró {hora(l.fecha_cierre)}</span></div></div>
                <div className="calido-monto">{l.monto_estimado ? fmt(l.monto_estimado) : ""}</div>
              </div>} />
          </div>
          {p && <div style={{ marginBottom: 14 }}>
            <PanelCalido icono="🏆" tono="info" numero={m.cantidad} titulo={`postulada(s) en ${mesLargo(data.mes_actual.mes)}`}
              frase={`Ofertado ${fmt(m.monto)} (Kenott ${m.kenott} · Tactics ${m.tactics}). El resultado se marca en «cotizaciones por revisar».`}
              chips={<><span className="estado estado-ok">✓ {m.ganadas} ganada(s)</span><span className="estado estado-danger">✗ {m.perdidas} perdida(s)</span><span className="estado estado-warn">⏳ {m.esperando} esperando resultado</span></>}
              items={p.esperando} vacio="✓ Ninguna postulada esperando resultado"
              fila={(l) => <div key={l.codigo} className="calido-fila clickable" onClick={() => irA("licitaciones", l.codigo)}>
                <div><div className="calido-nom">{l.nombre}</div>
                  <div className="calido-meta"><Emp e={l.empresa} /><span>{l.codigo}</span><span>· {l.organismo}</span>
                    <span>· postulada {l.postulada_en ? fecha(l.postulada_en) : "—"}{l.por ? ` por ${quien(l.por)}` : ""}</span>
                    {l.cot_numero ? <span>· N{l.cot_numero}</span> : <span className="estado estado-warn">sin cotización en el sistema</span>}
                    {l.cierre && <span>· {new Date(l.cierre) < new Date() ? "cerró" : "cierra"} {fecha(l.cierre)}</span>}</div></div>
                <div className="calido-monto">{l.total ? fmt(l.total) : ""}</div>
              </div>}
              pie={p.total_esperando > p.esperando.length && <button className="link" onClick={() => irA("licitaciones")}>y {p.total_esperando - p.esperando.length} más en Merc. Público → Postuladas</button>} />
          </div>}
        </>;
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

export default function Dashboard({ notify, irA, esAdmin, depto, modo = "resumen" }) {
  const [mesCompras, setMesCompras] = useState(null);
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
  const { mes_actual: m, cuentas_por_cobrar: cxc, cuentas_por_pagar: cxp, catalogo, cotizaciones, por_comprar: porComprar, licitaciones: lic } = data;

  const datos = modo === "datos"; // Producción: todos los números y gráficos
  return (
    <>
      {!datos && <QueHacer tareas={(data.tareas || []).filter((t) => !depto || t.depto === depto)} irA={irA} notify={notify} onCambio={cargar} />}

      {!datos && <div className="kpis">
        <Kpi label={`Ventas de ${mesLargo(m.mes)} (neto)`} valor={fmt(m.ventas)} sub={`${m.cantidad} venta(s)`} acento onClick={() => irA("ventas")} />
        {esAdmin && <Kpi label={`Ganancia de ${mesLargo(m.mes)}`} valor={fmt(m.utilidad)} sub={`margen ${fmt(m.margen)} (${m.margen_pct}%) − gastos ${fmt(m.gastos)} netos${m.estimadas ? ` · ${m.estimadas} venta(s) con costo estimado (aún sin compra completa)` : " · costo real de compras"}`} alerta={m.utilidad < 0} />}
        <Kpi label="Nos deben (por cobrar)" valor={fmt(cxc.total)} sub={cxc.vencido > 0 ? `⚠ ${fmt(cxc.vencido)} ya vencido` : `${cxc.documentos} venta(s) por cobrar`} alerta={cxc.vencido > 0} onClick={() => irA("ventas")} />
        {esAdmin && <Kpi label="Debemos (por pagar)" valor={fmt(cxp.total)} sub={cxp.vencido > 0 ? `⚠ ${fmt(cxp.vencido)} ya vencido` : `${cxp.documentos} compra(s) por pagar`} alerta={cxp.vencido > 0} onClick={() => irA("por-pagar")} />}
      </div>}

      {!datos && depto === "finanzas" && <ResumenAreas data={data} irA={irA} />}
      {!datos && depto === "finanzas" && esAdmin && <PorRevisarProduccion data={data} irA={irA} notify={notify} />}

      {datos && esAdmin && data.desvios_costo?.length > 0 && <DesviosCosto lista={data.desvios_costo} irA={irA} />}
      {datos && esAdmin && <ResumenVentas notify={notify} irA={irA} />}

      {depto !== "finanzas" && !datos && <div style={{ display: "flex", justifyContent: "center", margin: "4px 0 16px" }}>
        <button className="btn btn-ghost" onClick={cambiarVerMas}>{verMas ? "▲ Ocultar números y gráficos" : "▼ Ver todos los números y gráficos"}</button>
      </div>}

      {((datos) || (verMas && depto !== "finanzas")) && <>
      <div className="toolbar" style={{ justifyContent: "space-between" }}>
        <div className="dash-titulo">Gráfico · ventas y compras por mes</div>
        <div style={{ display: "flex", gap: 8 }}>
          <select className="filter-select" value={meses} onChange={(e) => setMeses(Number(e.target.value))}>
            {[3, 6, 12].map((n) => <option key={n} value={n}>Últimos {n} meses</option>)}
          </select>
          <button className="btn btn-ghost" onClick={cargar}>↻</button>
        </div>
      </div>
      {esAdmin ? <NumerosPeriodo notify={notify} irA={irA} catalogo={catalogo} /> : <div className="kpis">
        <Kpi label="Catálogo" valor={catalogo.productos.toLocaleString("es-CL")} sub={`${catalogo.sin_precio} sin precio · ${catalogo.con_aviso} por revisar`} />
      </div>}

      <div className="panel">
        <div className="panel-titulo">{esAdmin ? "Ventas vs. compras por mes (neto, sin IVA)" : "Ventas por mes (neto, sin IVA)"}</div>
        <GraficoMeses serie={data.serie} conCompras={esAdmin} onMes={esAdmin ? setMesCompras : undefined} />
        {esAdmin && <ComprasDelMes serie={data.serie} mes={mesCompras} setMes={setMesCompras} notify={notify} irA={irA} />}
      </div>

      <div className="dash-grid">
        {esAdmin && (
          <Plegable clave="por_comprar" titulo="Ventas por comprar" resumen={porComprar.cantidad ? `${porComprar.cantidad} sin órdenes de compra` : "✓ 0"} vacio={!porComprar.cantidad}>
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
          </Plegable>
        )}

        <Plegable clave="cxc" titulo="Cuentas por cobrar" resumen={<>{cxc.documentos} venta(s) · <b>{fmt(cxc.total)}</b>{cxc.vencido > 0 ? <b style={{ color: "var(--danger)" }}> · vencido {fmt(cxc.vencido)}</b> : ""}</>} ir={() => irA("ventas")}>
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
        </Plegable>

        <Plegable clave="top" titulo="Productos más vendidos" resumen={`${data.top_productos.length} producto(s) · ${fmt(data.top_productos.reduce((a, p) => a + (Number(p.venta) || 0), 0))}`}>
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
        </Plegable>

        <Plegable clave="cot" titulo="Cotizaciones y últimas ventas" resumen={`${cotizaciones.emitidas} emitidas · ${cotizaciones.ganadas} ganadas · ${fmt(cotizaciones.monto_emitido)}`}>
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
        </Plegable>
      </div>
      </>}
    </>
  );
}

// Panel plegado: solo título y su cifra; «▸ ver» despliega la tabla (recuerda cuáles dejaste abiertos)
function Plegable({ clave, titulo, resumen, ir, vacio, children }) {
  const [abierto, setAbierto] = useState(() => { try { return localStorage.getItem(`plegable_${clave}`) === "1"; } catch { return false; } });
  const alternar = () => setAbierto((a) => { try { localStorage.setItem(`plegable_${clave}`, a ? "0" : "1"); } catch { /* */ } return !a; });
  return (
    <div className={`panel plegable ${abierto ? "abierto" : ""}`}>
      <div className="plegable-cab" onClick={vacio ? undefined : alternar} style={{ cursor: vacio ? "default" : "pointer" }}>
        <span className="plegable-titulo">{titulo}</span>
        <span className="plegable-resumen">{resumen}</span>
        <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
          {ir && <button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); ir(); }}>Abrir pestaña →</button>}
          {!vacio && <button className="btn btn-ghost btn-sm">{abierto ? "▾ ocultar" : "▸ ver"}</button>}
        </span>
      </div>
      {abierto && !vacio && <div style={{ marginTop: 8 }}>{children}</div>}
    </div>
  );
}

// Números del período (mismo selector que los otros recuadros del Inicio; por defecto todo el año)
function NumerosPeriodo({ notify, irA, catalogo }) {
  const [revisarCat, setRevisarCat] = useState(false);
  const [periodo, setPeriodo] = useState(() => { try { return localStorage.getItem("numeros_periodo") || "anio"; } catch { return "anio"; } });
  const [d, setD] = useState(null);
  useEffect(() => {
    const hoy = new Date().toLocaleDateString("sv-SE");
    const desde = (PERIODOS_INICIO.find(([v]) => v === periodo) || PERIODOS_INICIO[4])[2](hoy);
    api(`/dashboard/periodo?desde=${desde}&hasta=${hoy}`).then(setD).catch((e) => notify(e.message, "danger"));
  }, [periodo, notify]);
  const elegir = (v) => { setPeriodo(v); try { localStorage.setItem("numeros_periodo", v); } catch { /* */ } };
  const t = (PERIODOS_INICIO.find(([v]) => v === periodo) || [])[1] || "";
  return <>
    <div className="toolbar" style={{ justifyContent: "space-between", marginBottom: 6 }}>
      <div className="dash-titulo">Números · {t.toLowerCase()}</div>
      <span className="chips" style={{ margin: 0 }}>{PERIODOS_INICIO.map(([v, x]) => <button key={v} className={`chip ${periodo === v ? "activo" : ""}`} onClick={() => elegir(v)}>{x}</button>)}</span>
    </div>
    {revisarCat && <RevisionPrecios notify={notify} inicial="aviso" catalogo={catalogo} onClose={() => setRevisarCat(false)} />}
    {!d ? <div className="mini"><span className="spinner"></span>Cargando…</div> : <div className="kpis">
      <Kpi label="Margen de las ventas" valor={fmt(d.margen.margen)} sub={`${String(d.margen.pct).replace(".", ",")}% sobre ${fmt(d.margen.ventas)} · ${d.margen.n} venta(s)`} />
      <Kpi label="Caja" valor={fmt(d.caja.neto)} sub={`cobros +${fmt(d.caja.cobros)} / pagos −${fmt(d.caja.pagos)}`} alerta={d.caja.neto < 0} />
      <Kpi label="📦 Inventario bodega" valor={fmt(d.bodega.monto)} onClick={() => irA("inventario")}
        sub={`${d.bodega.productos} producto(s) distintos · entró ${fmt(d.bodega.entro)} · salió ${fmt(d.bodega.salio)}${d.bodega.sobrantes ? ` · sobrantes ${fmt(d.bodega.sobrantes)}` : ""}${d.bodega.quietos ? ` · ⚠ ${d.bodega.quietos} sin movimiento +90 días (${fmt(d.bodega.monto_quieto)})` : ""}`} alerta={d.bodega.quietos > 0} />
      <Kpi label="Ventas sin órdenes" valor={d.sin_ordenes} sub={d.sin_ordenes ? "por comprar (Operativo)" : "✓ todas con su compra"} onClick={d.sin_ordenes ? () => irA("ventas") : undefined} />
      <Kpi label="Catálogo" valor={catalogo.productos.toLocaleString("es-CL")} sub={`${catalogo.sin_precio} sin precio · ${catalogo.con_aviso} por revisar · ${catalogo.antiguos} precios de +${catalogo.meses_antiguo} meses · toca para revisarlos`} onClick={() => setRevisarCat(true)} />
    </div>}
  </>;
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
function GraficoMeses({ serie, conCompras = true, onMes }) {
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
            <div key={s.mes} className="grupo" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => { setHover(hover === i ? null : i); onMes?.(s.mes); }} style={onMes ? { cursor: "pointer" } : undefined}>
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

// Compras recibidas del mes (las barras naranjas del gráfico), en orden, con la venta a la que pertenece cada una
function ComprasDelMes({ serie, mes, setMes, notify, irA }) {
  const meses = serie.filter((s) => s.compras > 0).map((s) => s.mes);
  const sel = mes || meses[meses.length - 1] || serie[serie.length - 1]?.mes;
  const [data, setData] = useState(null);
  const [abierto, setAbierto] = useState(false);
  const [orden, setOrden] = useState(null);
  useEffect(() => { if (!abierto || !sel) return; setData(null); api(`/dashboard/compras-mes?mes=${sel}`).then(setData).catch((e) => notify(e.message, "danger")); }, [abierto, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (mes) setAbierto(true); }, [mes]);
  const verOrden = async (id) => { try { setOrden(await api(`/ordenes-compra/${id}`)); } catch (e) { notify(e.message, "danger"); } };
  const nom = (m) => { const [y, mm] = m.split("-"); return `${["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"][Number(mm) - 1]} ${y.slice(2)}`; };
  return <div style={{ marginTop: 10 }}>
    <button className="btn btn-ghost btn-sm" onClick={() => setAbierto(!abierto)}>{abierto ? "▾" : "▸"} Ver las compras del mes y a qué venta pertenecen</button>
    {abierto && <div style={{ marginTop: 8 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
        {serie.map((s) => <button key={s.mes} className={`chip ${s.mes === sel ? "activo" : ""}`} onClick={() => setMes(s.mes)}>{nom(s.mes)}{s.compras > 0 ? ` · ${fmt(s.compras)}` : ""}</button>)}
      </div>
      {!data ? <Cargando /> : data.compras.length === 0 ? <div className="mini">Sin compras recibidas en {nom(sel)}.</div> : <div className="table-wrap">
        <table className="table table-compacta">
          <thead><tr><th>Recibida</th><th>Compra</th><th>Proveedor · factura</th><th>Pertenece a</th><th style={{ textAlign: "right" }}>Neto<div className="mini" style={{ textTransform: "none" }}>sin IVA</div></th></tr></thead>
          <tbody>{data.compras.map((c) => <tr key={c.id}>
            <td className="mini">{fecha(c.fecha)}</td>
            <td><button className="link" onClick={() => verOrden(c.id)} title="Ver la compra y sus productos">{c.numero}</button><div className="mini">{c.empresa === "tactics" ? "Tactics" : "Kenott"}</div></td>
            <td>{c.proveedor || "—"}{c.documento && <div className="mini">factura {c.documento}</div>}</td>
            <td>{c.venta_id ? <button className="link" onClick={() => irA("ventas", c.venta_id)} title="Abrir la venta">{c.venta} · {c.cliente}</button> : <span className="mini">{c.destino === "inventario" ? "📦 Bodega (inventario)" : "Sin venta"}</span>}
              {c.venta_estado === "anulada" && <div className="mini" style={{ color: "var(--danger)" }}>venta anulada</div>}</td>
            <td className="price-cell">{fmt(c.neto)}</td>
          </tr>)}</tbody>
        </table>
        <div className="mini" style={{ marginTop: 6 }}>{data.compras.length} compra(s) recibidas en {nom(sel)} · total <b>{fmt(data.neto)}</b> neto. Toca el N° para ver sus productos, o la venta para abrirla.</div>
      </div>}
    </div>}
    {orden && <DetalleOrden orden={orden} esAdmin puedeOperar notify={notify} onClose={() => setOrden(null)}
      onEditar={() => notify("Para editar los productos ve a Operativo → Compras", "danger")}
      onCambio={() => verOrden(orden.id)} onEliminada={() => setOrden(null)} />}
  </div>;
}

// Resumen de gerencia: lo básico de cada área, para ir directo a lo que hay que hacer
function ResumenAreas({ data, irA }) {
  const { cuentas_por_cobrar: cxc, cuentas_por_pagar: cxp, mes_actual: m, iva } = data;
  const Caja = ({ titulo, valor, sub, alerta, ir }) => <div className={`stat-card clickable ${alerta ? "alerta" : ""}`} onClick={ir} style={{ cursor: "pointer" }}>
    <div className="stat-label">{titulo}</div><div className="stat-value" style={{ fontSize: 20, color: alerta ? "var(--danger)" : undefined }}>{valor}</div><div className="mini">{sub}</div><div className="mini" style={{ color: "var(--accent)", marginTop: 4 }}>Ir →</div></div>;
  const ivaTot = (iva?.empresas || []).filter((e) => !e.pagado).reduce((a, e) => a + Math.max(0, e.a_pagar), 0);
  return <>
    <div className="dash-titulo" style={{ margin: "6px 0 8px" }}>Las áreas en un vistazo</div>
    <div className="stats">
      <Caja titulo="💰 Ventas y cobranza" valor={fmt(cxc.total)} sub={cxc.vencido > 0 ? `⚠ ${fmt(cxc.vencido)} vencido · ${cxc.documentos} venta(s) por cobrar` : `${cxc.documentos} venta(s) por cobrar · nada vencido`} alerta={cxc.vencido > 0} ir={() => irA("cobranza")} />
      <Caja titulo="🧾 Por pagar a proveedores" valor={fmt(cxp.total)} sub={cxp.vencido > 0 ? `⚠ ${fmt(cxp.vencido)} vencido` : `${cxp.documentos} compra(s) por pagar`} alerta={cxp.vencido > 0} ir={() => irA("por-pagar")} />
      <Caja titulo="🏦 IVA" valor={iva ? (ivaTot > 0 ? fmt(ivaTot) : "Sin pago") : "—"} sub={iva ? `${(iva.empresas || []).map((e) => `${e.empresa === "tactics" ? "Tactics" : "Kenott"} ${e.pagado ? "✓ pagado" : fmt(e.a_pagar)}`).join(" · ")} · vence ${iva.dias === 0 ? "hoy" : iva.dias === 1 ? "mañana" : `en ${iva.dias} días`}` : "ver el mes en la pestaña IVA"} alerta={iva && iva.dias <= 3 && ivaTot > 0} ir={() => irA("iva")} />
      <Caja titulo={`💸 Gastos de ${mesLargo(m.mes)}`} valor={fmt(m.gastos)} sub="netos, sin IVA · fletes, mano de obra, generales" ir={() => irA("gastos")} />
    </div>
  </>;
}

// Lo de Producción que hay que revisar: un resumen con acceso directo (el detalle y el trabajo se hacen en Producción)
function PorRevisarProduccion({ data, irA, notify }) {
  const [enc, setEnc] = useState(null);
  useEffect(() => { api("/encargos").then(setEnc).catch(() => setEnc([])); }, []);
  const c = data.cotizaciones || {};
  const lic = data.licitaciones || {};
  const pend = (enc || []).filter((e) => e.estado === "pendiente" && !e.aviso).length;
  const resp = (enc || []).filter((e) => e.estado === "hecho" && !e.visto).length;
  const filas = [
    c.abiertas > 0 && ["📨", `${c.abiertas} cotización(es) esperando respuesta`, `${fmt(c.monto_abierto)} · revisa el estado y pide a Comercial que las marque`],
    lic.nuevas > 0 && ["📋", `${lic.nuevas} oportunidad(es) de Mercado Público sin revisar`, "ábrelas, evalúa si conviene y envíale la indicación a Comercial"],
    data.por_comprar?.cantidad > 0 && ["🛒", `${data.por_comprar.cantidad} venta(s) sin órdenes de compra`, "Operativo debe comprar"],
    data.desvios_costo?.length > 0 && ["📉", `${data.desvios_costo.length} venta(s) con costo distinto al cotizado`, "cotizado vs real"],
    pend > 0 && ["📌", `${pend} encargo(s) a Comercial sin hacer`, "los ves y retiras en Producción"],
    resp > 0 && ["📬", `${resp} respuesta(s) o aviso(s) de Comercial sin ver`, "también salen en Pendientes de hoy"],
  ].filter(Boolean);
  return <div className="panel">
    <CabCalida icono="🏭" numero={filas.length || null} titulo={filas.length ? "tema(s) de Producción por revisar" : "Producción al día"}
      frase="Cotizaciones, oportunidades y compras que esperan algo de ti o de Comercial. El detalle y el trabajo, en Producción."
      accion={<span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button className="btn btn-ghost btn-sm" onClick={() => pedirAComercial({ notify })}>✉ Mensaje a Comercial</button>
        <button className="btn btn-primary btn-sm" onClick={() => irA("produccion")}>Ir a Producción →</button>
      </span>} />
    {!filas.length ? <div className="mini">✓ Nada pendiente en Producción.</div> : filas.map(([ic, t, d], k) => <div key={k} className="tarea clickable" style={{ cursor: "pointer" }} onClick={() => irA("produccion")}>
      <span className="tarea-icono">{ic}</span><div className="tarea-texto"><div>{t}</div><div className="mini">{d}</div></div>
      <div className="tarea-acciones"><button className="btn btn-ghost btn-sm">Ver →</button></div></div>)}
  </div>;
}
