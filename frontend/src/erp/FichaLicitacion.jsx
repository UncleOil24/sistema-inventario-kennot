// Ficha de licitación: la matriz para trabajar una licitación (no Compra Ágil), en tres etapas para no gastar
// esfuerzo en todas: 1 Ver (lo clave para decidir) → 2 Trabajar (bases, cuadro de evaluación, comparación con la
// cotización) → 3 Participar (documentos por empresa, anexos, datos para rellenar y freno antes de postular).
import { useState, useEffect, useCallback, useRef } from "react";
import { api, fmt, fecha, authFetch, API_URL, descargar } from "./lib";
import { Modal, Cargando, confirmar } from "./ui";

// Documento que suma puntaje (ej. pacto de integridad): aunque sea opcional, cuenta como pendiente urgente
export const sumaPuntos = (d) => !!d.puntaje || /puntaje|puntos|punt[uú]a|evaluaci[oó]n/i.test(d.detalle || "") || /integridad/i.test(d.doc || "");
export const faltaDoc = (d) => (d.obligatorio || sumaPuntos(d)) && d.origen !== "registro" && !d.listo;
const hoyChile = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });

const EMPRESAS = [["kenott", "Kenott"], ["tactics", "Tactics"], ["ambas", "Ambas"]];
const NOMBRE_EMP = { kenott: "Kenott", tactics: "Tactics" };
const TIPO_DOC = { administrativo: "Administrativo", tecnico: "Técnico", economico: "Económico" };
const SUGERENCIAS_DOC = ["Patente comercial", "Reglamento Ley Karin", "Programa de integridad", "Certificado de vigencia de la sociedad", "Datos bancarios", "Declaración jurada de no inhabilidad", "Certificado de antecedentes laborales (F30)", "Escritura de constitución"];
const DATOS = [["razon_social", "Razón social"], ["rut", "RUT empresa"], ["giro", "Giro"], ["direccion", "Dirección"], ["comuna", "Comuna"], ["telefono", "Teléfono"], ["email", "Correo"], ["representante", "Representante legal"], ["rut_representante", "RUT representante"], ["banco", "Banco"], ["tipo_cuenta", "Tipo de cuenta"], ["numero_cuenta", "N° de cuenta"]];
const hora = (d) => new Date(d).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

async function subirVarios(path, archivos, extra = {}) {
  const fd = new FormData();
  [...archivos].forEach((a) => fd.append("archivos", a));
  Object.entries(extra).forEach(([k, v]) => fd.append(k, v));
  const res = await authFetch(`${API_URL}/api${path}`, { method: "POST", body: fd });
  let data; try { data = await res.json(); } catch { throw new Error(`Error ${res.status} del servidor`); }
  if (!res.ok || !data.ok) throw new Error(data.error || `Error ${res.status}`);
  return data.data;
}
async function subirUno(path, archivo, extra = {}) {
  const fd = new FormData(); fd.append("archivo", archivo);
  Object.entries(extra).forEach(([k, v]) => fd.append(k, v));
  const res = await authFetch(`${API_URL}/api${path}`, { method: "POST", body: fd });
  let data; try { data = await res.json(); } catch { throw new Error(`Error ${res.status} del servidor`); }
  if (!res.ok || !data.ok) throw new Error(data.error || `Error ${res.status}`);
  return data.data;
}
const ver = (path, nombre) => import("./Visor").then((m) => m.verArchivo(path, nombre));

export default function FichaLicitacion({ codigo, notify, onClose, onCambio }) {
  const [l, setL] = useState(null);
  const [archivos, setArchivos] = useState([]);
  const [tab, setTab] = useState("ver");
  const [leyendo, setLeyendo] = useState(false);
  const cargar = useCallback(async () => {
    try {
      const [d, a] = await Promise.all([api(`/mercado-publico/licitaciones/${encodeURIComponent(codigo)}`), api(`/mercado-publico/licitaciones/${encodeURIComponent(codigo)}/archivos`)]);
      setL(d); setArchivos(a);
      return d;
    } catch (e) { notify(e.message, "danger"); return null; }
  }, [codigo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { cargar().then((d) => { if (d?.trabajo_etapa) setTab(d.trabajo_etapa); }); }, [cargar]);
  const guardar = async (cambios, aviso) => {
    try { const d = await api(`/mercado-publico/licitaciones/${encodeURIComponent(codigo)}`, { method: "PUT", body: cambios }); setL((x) => ({ ...x, ...d })); if (aviso) notify(aviso); onCambio?.(); return d; }
    catch (e) { notify(e.message, "danger"); return null; }
  };
  const etapa = async (e) => { await guardar({ trabajo_etapa: e }); setTab(e); };

  if (!l) return <Modal titulo={`// Ficha de licitación ${codigo}`} onClose={onClose} ancho={980}><Cargando /></Modal>;
  const horas = l.fecha_cierre ? (new Date(l.fecha_cierre) - Date.now()) / 3600e3 : null;
  const cierreTxt = horas == null ? "sin fecha de cierre" : horas < 0 ? `cerró el ${hora(l.fecha_cierre)}` : horas < 48 ? `cierra en ${Math.round(horas)} hora(s)` : `cierra en ${Math.floor(horas / 24)} días · ${hora(l.fecha_cierre)}`;
  const docs = l.documentos || [];
  const pendientes = docs.filter(faltaDoc);
  const PASOS = [["ver", "1 · Ver", "lo clave para decidir"], ["trabajar", "2 · Trabajar", "bases y análisis"], ["participar", "3 · Participar", "documentos y anexos"]];

  return (
    <Modal titulo={`// Ficha de licitación ${l.codigo}`} onClose={onClose} ancho={1000}
      footer={<>
        <a className="btn btn-ghost" href={l.ficha} target="_blank" rel="noreferrer">Ver en Mercado Público ↗</a>
        <button className="btn btn-ghost" onClick={onClose}>Cerrar</button>
      </>}>
      <div className="fl-cab">
        <div className="calido-nom" style={{ fontSize: 15 }}>{l.nombre}</div>
        <div className="calido-meta"><span>{l.organismo}</span><span className={horas != null && horas >= 0 && horas < 24 ? "estado estado-danger" : horas != null && horas >= 0 && horas < 72 ? "estado estado-warn" : ""}>{cierreTxt}</span>
          {l.empresa_postula && <span className={`estado ${l.empresa_postula === "tactics" ? "estado-info" : "estado-ok"}`}>Postula {l.empresa_postula === "ambas" ? "Kenott y Tactics" : NOMBRE_EMP[l.empresa_postula]}</span>}
          {docs.length > 0 && <span className={`estado ${pendientes.length ? "estado-warn" : "estado-ok"}`}>docs {docs.filter((d) => d.listo || d.origen === "registro").length}/{docs.length}</span>}</div>
      </div>
      <div className="fl-pasos">
        {PASOS.map(([k, t, s], i) => {
          const habil = k === "ver" || l.trabajo_etapa === "participar" || (k === "trabajar" && l.trabajo_etapa);
          return <button key={k} className={`fl-paso ${tab === k ? "activo" : ""} ${habil ? "" : "apagado"}`} onClick={() => (habil ? setTab(k) : notify(i === 1 ? "Primero decide si conviene: «Trabajar esta licitación» en la etapa 1" : "Pasa a esta etapa desde «Trabajar»", "info"))}>
            <b>{t}</b><span>{s}</span></button>;
        })}
      </div>
      {tab === "ver" && <EtapaVer l={l} guardar={guardar} onTrabajar={() => etapa("trabajar")} />}
      {tab === "trabajar" && <EtapaTrabajar l={l} archivos={archivos} notify={notify} guardar={guardar} leyendo={leyendo} setLeyendo={setLeyendo}
        recargar={cargar} onParticipar={() => etapa("participar")} />}
      {tab === "participar" && <EtapaParticipar l={l} archivos={archivos} notify={notify} guardar={guardar} recargar={cargar} pendientes={pendientes} />}
    </Modal>
  );
}

// --- 1 · Ver: lo clave para decidir si vale la pena trabajarla ---
function EtapaVer({ l, guardar, onTrabajar }) {
  const [todos, setTodos] = useState(false);
  const items = l.items || [];
  const a = l.analisis;
  const inadm = (l.documentos || []).filter((d) => d.inadmisible);
  return <>
    <div className="stats" style={{ marginBottom: 10 }}>
      <div className="stat-card"><div className="stat-label">💰 Presupuesto (con IVA)</div><div className="stat-value" style={{ fontSize: 20 }}>{l.presupuesto ? fmt(l.presupuesto) : l.monto_estimado ? fmt(l.monto_estimado) : "—"}</div><div className="mini">{l.presupuesto ? "según las bases" : l.monto_estimado ? "monto informado en el portal" : "no informado"}</div></div>
      <div className="stat-card"><div className="stat-label">📦 Productos</div><div className="stat-value" style={{ fontSize: 20 }}>{items.length}</div><div className="mini">{l.lugar_entrega ? `entrega: ${l.lugar_entrega}` : "lugar de entrega por revisar"}</div></div>
      <div className="stat-card"><div className="stat-label">❓ Preguntas del foro</div><div className="stat-value" style={{ fontSize: 20 }}>{(l.preguntas || []).length}</div><div className="mini">{(l.preguntas || []).length ? `${l.preguntas.filter((p) => p.respuesta).length} respondidas` : "sin cargar"}</div></div>
      <div className="stat-card"><div className="stat-label">🏁 Criterios de evaluación</div>
        {(a?.criterios || []).length ? <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 4 }}>{a.criterios.slice(0, 4).map((c, k) => <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13 }}><span>{c.criterio}</span><b className="fl-crit-peso" style={{ fontSize: 13, minWidth: 0 }}>{c.peso != null ? `${c.peso}%` : "—"}</b></div>)}
          {a.criterios.length > 4 && <span className="mini">y {a.criterios.length - 4} más</span>}</div>
          : <><div className="stat-value" style={{ fontSize: 16 }}>Sin criterios en bases</div><div className="mini">se llenan al subir las bases en «Trabajar»</div></>}</div>
    </div>
    {a?.resumen && <div className="aviso info" style={{ marginBottom: 10 }}>📝 {a.resumen}</div>}
    <div className="fl-seccion"><h4>📦 Qué piden</h4>
      {!items.length ? <div className="mini">El portal no trae el detalle de productos: revisa las bases.</div> : <table className="table table-compacta"><tbody>
        {(todos ? items : items.slice(0, 8)).map((i, k) => <tr key={k}><td>{i.producto || i.descripcion}{i.descripcion && i.producto && <div className="mini">{i.descripcion}</div>}</td><td className="price-cell">{i.cantidad} {String(i.unidad || "").toLowerCase()}</td></tr>)}
      </tbody></table>}
      {items.length > 8 && <button className="calido-mas" onClick={() => setTodos(!todos)}>{todos ? "▴ ver menos" : `▾ ver ${items.length - 8} más`}</button>}
    </div>
    <div className="fl-seccion"><h4>📋 Requisitos principales</h4>
      {!a ? <div className="mini">Aún no se leen las bases. Si la licitación conviene, pasa a «Trabajar» y súbelas: el sistema saca los requisitos, el cuadro de evaluación y los documentos.</div> : <>
        {(a.alertas || []).length > 0 && <ul className="fl-alertas">{a.alertas.map((x, k) => <li key={k}>⚠ {x}</li>)}</ul>}
        <div className="mini">{(l.documentos || []).length} documento(s) exigido(s){inadm.length ? ` · ${inadm.length} dejan la oferta inadmisible si faltan` : ""}{a.plazo_entrega ? ` · plazo de entrega: ${a.plazo_entrega}` : ""}</div>
      </>}
    </div>
    <div className="fl-seccion"><h4>❓ Preguntas y respuestas</h4>
      {!(l.preguntas || []).length ? <div className="mini">Sin preguntas cargadas. En el portal: «Preguntas licitación» → «Descargar preguntas», y súbelas en «Trabajar» como «Preguntas del foro».</div>
        : <Preguntas lista={l.preguntas} />}
    </div>
    {!l.trabajo_etapa ? <div className="que-hacer-ahora" style={{ borderColor: "rgba(47,158,140,.6)", background: "rgba(47,158,140,.08)" }}>
      <span className="qha-ico">🧭</span>
      <div className="qha-txt"><h4 style={{ color: "#1f6b5f" }}>¿Conviene trabajarla?</h4><div className="mini">Si los productos son del rubro, el presupuesto alcanza y el organismo paga, pásala a trabajo: ahí subes las bases y se analiza completa.</div></div>
      <button className="btn btn-primary" onClick={onTrabajar}>Trabajar esta licitación →</button>
    </div> : <div className="mini" style={{ color: "var(--success)" }}>✓ En trabajo: sigue en la etapa {l.trabajo_etapa === "participar" ? "3 · Participar" : "2 · Trabajar"}.</div>}
  </>;
}

// Tope (si las bases lo fijan), precio techo del llamado anterior y margen real con el flete
function CompararTope({ c, a, flete }) {
  const neto = Number(c.subtotal) || Math.round((Number(c.total) || 0) / 1.19), conIva = Number(c.total) || 0;
  const costo = Number(c.costo_total) || 0, fl = flete?.costo || 0;
  const tope = Number(a.monto_tope) || 0, topeComp = a.monto_tope_neto ? neto : conIva;
  const techo = Number(a.llamado_anterior?.precio_techo) || 0;
  const margen = costo ? neto - costo - fl : null;
  return <div className="mini" style={{ marginTop: 4 }}>
    {tope > 0 && (topeComp > tope ? <div style={{ color: "var(--danger)" }}>⛔ Supera el monto tope por {fmt(topeComp - tope)}: queda fuera de bases</div> : <div>✓ Bajo el monto tope ({fmt(tope - topeComp)} de holgura)</div>)}
    {techo > 0 && (neto > techo ? <div style={{ color: "var(--danger)" }}>⚠ Neto {fmt(neto)} sobre el precio techo del llamado anterior ({fmt(techo)}): riesgo de que vuelva a quedar desierto</div> : <div>✓ Neto {fmt(neto)} bajo el precio techo del llamado anterior ({fmt(techo)})</div>)}
    {margen != null && <div style={{ color: margen < 0 ? "var(--danger)" : undefined }}>{margen < 0 ? "⚠" : "💵"} Margen real{fl ? " con flete" : ""}: {fmt(margen)} ({neto ? Math.round((margen / neto) * 100) : 0}%) = neto {fmt(neto)} − costo {fmt(costo)}{fl ? ` − flete ${fmt(fl)}` : ""}</div>}
  </div>;
}

// Segundo llamado: por qué quedó desierto el anterior, quiénes ofertaron y cuánto, y qué hacer distinto
function LlamadoAnterior({ l, a, onSubir }) {
  const la = a.llamado_anterior;
  const es = a.es_segundo_llamado || /segundo llamado|2[°º]? ?llamado|nuevo llamado/i.test(`${l.nombre} ${l.descripcion || ""}`);
  if (!la && !es) return null;
  if (!la) return <div className="que-hacer-ahora" style={{ marginBottom: 10 }}>
    <span className="qha-ico">📉</span>
    <div className="qha-txt"><h4>Es un segundo llamado: el anterior quedó desierto{a.codigo_llamado_anterior ? ` (${a.codigo_llamado_anterior})` : ""}</h4>
      <div className="mini">Sube el acta o el decreto de deserción del llamado anterior (o una captura de su pantalla en Mercado Público): el sistema dice por qué quedó desierto, quiénes ofertaron, cuánto, y el precio techo para no repetir el error.</div></div>
    <button className="btn btn-primary" onClick={onSubir}>Subir acta del anterior</button>
  </div>;
  const ofertas = [...(la.ofertas || [])].sort((x, y) => (Number(x.monto) || 0) - (Number(y.monto) || 0));
  return <div className="fl-seccion alerta"><h4>📉 Por qué quedó desierto el llamado anterior{la.codigo ? ` (${la.codigo})` : ""}</h4>
    <div style={{ marginBottom: 6 }}><b>{la.motivo_confirmado === false ? "Motivo probable" : "Motivo"}:</b> {la.motivo}</div>
    {la.presupuesto > 0 && <div className="mini">Presupuesto informado: {fmt(la.presupuesto)} {la.presupuesto_neto ? "neto" : ""}</div>}
    {ofertas.length > 0 && <table className="table table-compacta" style={{ margin: "6px 0" }}><thead><tr><th>Ofertó</th><th>RUT</th><th style={{ textAlign: "right" }}>Monto</th><th>Por qué no ganó</th></tr></thead><tbody>
      {ofertas.map((o, k) => <tr key={k}><td>{o.proveedor}</td><td className="mini">{o.rut || "—"}</td><td className="price-cell">{o.monto ? fmt(o.monto) : "—"}</td><td className="mini">{o.motivo_rechazo || "—"}</td></tr>)}
    </tbody></table>}
    {(la.documentos_que_faltaron || []).length > 0 && <div className="mini">📄 Documentos que dejaron ofertas fuera: <b>{la.documentos_que_faltaron.join(", ")}</b> · revisa que estén en la lista de la etapa 3.</div>}
    {la.precio_techo > 0 && <div style={{ marginTop: 6 }}>🎯 <b>Precio techo recomendado: {fmt(la.precio_techo)} neto</b> (incluido el flete)</div>}
    {la.recomendacion && <div className="aviso info" style={{ marginTop: 6 }}>💡 {la.recomendacion}</div>}
    <div className="mini">Leído de: {(la.archivos || []).join(", ")}</div>
  </div>;
}

function Preguntas({ lista }) {
  const [todas, setTodas] = useState(false);
  return <>
    {(todas ? lista : lista.slice(0, 3)).map((p, k) => <div key={k} className="fl-pregunta"><div><b>P{k + 1}.</b> {p.pregunta}</div><div className={p.respuesta ? "" : "mini"}>↳ {p.respuesta || "sin respuesta aún"}</div></div>)}
    {lista.length > 3 && <button className="calido-mas" onClick={() => setTodas(!todas)}>{todas ? "▴ ver menos" : `▾ ver ${lista.length - 3} más`}</button>}
  </>;
}

// --- 2 · Trabajar: subir bases y anexos, análisis, cuadro de evaluación y comparación con la cotización ---
function EtapaTrabajar({ l, archivos, notify, guardar, leyendo, setLeyendo, recargar, onParticipar }) {
  const [tipo, setTipo] = useState("bases");
  const input = useRef(null);
  const [pres, setPres] = useState(l.presupuesto ? Math.round(l.presupuesto) : "");
  const [grupos, setGrupos] = useState(l.grupos || []);
  useEffect(() => { setPres(l.presupuesto ? Math.round(l.presupuesto) : ""); setGrupos(l.grupos || []); }, [l.presupuesto, l.grupos]);
  const a = l.analisis || {};
  const subir = async (files) => {
    if (!files?.length) return;
    setLeyendo(true);
    try {
      const r = await subirVarios(`/mercado-publico/licitaciones/${encodeURIComponent(l.codigo)}/archivos`, files, { tipo });
      notify(r.leido ? "✓ Leído: la ficha se completó con lo de las bases (revísalo)" : "✓ Archivo guardado");
      await recargar();
    } catch (e) { notify(e.message, "danger"); } finally { setLeyendo(false); if (input.current) input.current.value = ""; }
  };
  const releer = async () => { setLeyendo(true); try { await api(`/mercado-publico/licitaciones/${encodeURIComponent(l.codigo)}/analizar`, { method: "POST" }); notify("✓ Bases leídas de nuevo"); await recargar(); } catch (e) { notify(e.message, "danger"); } finally { setLeyendo(false); } };
  const borrar = async (x) => { if (!(await confirmar(`¿Quitar «${x.nombre_archivo}» de la ficha?`, { boton: "Quitar", peligro: true }))) return; try { await api(`/mercado-publico/archivos/${x.id}`, { method: "DELETE" }); await recargar(); } catch (e) { notify(e.message, "danger"); } };
  const cots = l.cotizaciones || [];
  const presN = Number(pres) || 0;
  const TIPOS = [["bases", "📘 Bases"], ["anexo", "📎 Anexos"], ["preguntas", "❓ Preguntas del foro"], ["anterior", "📉 Llamado anterior (acta o decreto de deserción)"]];
  return <>
    <div className="fl-seccion"><h4>📥 Bases, anexos y preguntas</h4>
      <div className="chips" style={{ marginBottom: 6 }}>{TIPOS.map(([k, t]) => <button key={k} className={`chip ${tipo === k ? "activo" : ""}`} onClick={() => setTipo(k)}>{t}</button>)}</div>
      <label className={`fl-subir ${leyendo ? "ocupado" : ""}`}>
        <input ref={input} type="file" multiple accept=".pdf,.docx,.xlsx,.xlsm,.png,.jpg,.jpeg,.txt,.csv" disabled={leyendo} onChange={(e) => subir(e.target.files)} style={{ display: "none" }} />
        {leyendo ? <><span className="spinner"></span> Leyendo los archivos… puede tardar 1 a 2 minutos</> : <>⬆ Toca para subir {tipo === "bases" ? "las bases (PDF o Word)" : tipo === "anexo" ? "los anexos" : tipo === "anterior" ? "el acta o decreto de deserción del llamado anterior (PDF o captura de la pantalla del proceso)" : "el archivo de preguntas del foro"} · el sistema los lee y completa la ficha</>}
      </label>
      {archivos.filter((x) => x.tipo !== "oferta").length > 0 && <div className="fl-archivos">
        {archivos.filter((x) => x.tipo !== "oferta").map((x) => <div key={x.id} className="fl-archivo">
          <span>{x.tipo === "bases" ? "📘" : x.tipo === "anexo" ? "📎" : x.tipo === "anterior" ? "📉" : "❓"} {x.nombre_archivo}</span>
          <span><button className="link mini" onClick={() => ver(`/mercado-publico/archivos/${x.id}?ver=1`, x.nombre_archivo)}>ver</button> · <button className="link mini" onClick={() => borrar(x)}>quitar</button></span>
        </div>)}
        <button className="btn btn-ghost btn-sm" disabled={leyendo} onClick={releer}>↻ Volver a leer todo</button>
      </div>}
    </div>

    {a.resumen && <div className="aviso info" style={{ marginBottom: 10 }}>📝 {a.resumen}{a.leido_en && <div className="mini">Leído {hora(a.leido_en)} de: {(a.archivos || []).join(", ")}</div>}</div>}
    {(a.alertas || []).length > 0 && <div className="fl-seccion alerta"><h4>⚠ Ojo con esto</h4><ul className="fl-alertas">{a.alertas.map((x, k) => <li key={k}>{x}</li>)}</ul></div>}

    <LlamadoAnterior l={l} a={a} onSubir={() => { setTipo("anterior"); input.current?.click(); }} />

    <div className="fl-seccion"><h4>💰 Presupuesto y nuestra oferta</h4>
      {a.monto_tope > 0 && <div className="aviso" style={{ marginBottom: 8 }}>⛔ <b>Monto tope: {fmt(a.monto_tope)} {a.monto_tope_neto ? "neto" : "con IVA"}</b> · superarlo deja la oferta fuera de bases.</div>}
      {l.flete && <div className="aviso" style={{ marginBottom: 8 }}>🚚 <b>Flete estimado: {fmt(l.flete.costo)}</b> · {l.flete.detalle}. Súmalo al costo: el precio ofertado tiene que cubrirlo.
        {(a.lugares_entrega || []).length > 0 && <details style={{ marginTop: 4 }}><summary className="mini">Ver los {a.lugares_entrega.length} lugares de entrega</summary><ul style={{ margin: "4px 0 0 18px" }}>{a.lugares_entrega.map((x, k) => <li key={k} className="mini">{x.nombre}{x.direccion ? ` · ${x.direccion}` : ""}{x.comuna ? ` · ${x.comuna}` : ""}</li>)}</ul></details>}
      </div>}
      <div className="fields-row">
        <div className="field"><label>Presupuesto disponible (con IVA)</label><input type="number" value={pres} onChange={(e) => setPres(e.target.value)} onBlur={() => guardar({ presupuesto: pres })} /></div>
        <div className="field"><label>Lugar de entrega</label><input defaultValue={l.lugar_entrega || ""} onBlur={(e) => e.target.value !== (l.lugar_entrega || "") && guardar({ lugar_entrega: e.target.value })} placeholder="Ej: Bodega municipal, Linares" /></div>
      </div>
      {!cots.length ? <div className="mini">Aún no hay cotización con este ID. Cuando la hagas, aquí se compara con el presupuesto.</div>
        : cots.map((c) => { const t = Number(c.total) || 0; const dif = presN ? Math.round(((t - presN) / presN) * 100) : null; const sobre = dif != null && dif > 0;
          return <div key={c.id} className={`fl-compara ${dif == null ? "" : sobre ? "mal" : "bien"}`}>
            <b>{c.empresa === "tactics" ? "Tactics" : "Kenott"} N{c.numero}</b> · {fmt(t)} con IVA
            {dif == null ? <span> · ingresa el presupuesto para comparar</span> : sobre ? <span> · <b>{dif}% sobre el presupuesto</b> ({fmt(t - presN)} de más): revisa precios o la oferta puede quedar fuera</span> : <span> · ✓ {Math.abs(dif)}% bajo el presupuesto ({fmt(presN - t)} de margen)</span>}
            <CompararTope c={c} a={a} flete={l.flete} />
          </div>; })}
      <div className="field" style={{ marginTop: 8 }}>
        <label>Por grupo (si las bases separan montos)</label>
        {grupos.map((g, k) => { const of = Number(g.oferta) || 0, mo = Number(g.monto) || 0; const dif = mo && of ? Math.round(((of - mo) / mo) * 100) : null;
          return <div key={k} className="fl-grupo">
            <input value={g.nombre} placeholder="Grupo" onChange={(e) => setGrupos(grupos.map((x, j) => (j === k ? { ...x, nombre: e.target.value } : x)))} />
            <input type="number" value={g.monto || ""} placeholder="Presupuesto con IVA" onChange={(e) => setGrupos(grupos.map((x, j) => (j === k ? { ...x, monto: e.target.value } : x)))} />
            <input type="number" value={g.oferta || ""} placeholder="Nuestra oferta con IVA" onChange={(e) => setGrupos(grupos.map((x, j) => (j === k ? { ...x, oferta: e.target.value } : x)))} />
            <span className={`mini ${dif != null && dif > 0 ? "stock-low" : ""}`}>{dif == null ? "" : dif > 0 ? `⚠ ${dif}% sobre` : `✓ ${Math.abs(dif)}% bajo`}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setGrupos(grupos.filter((_, j) => j !== k))}>✕</button>
          </div>; })}
        <span><button className="link" onClick={() => setGrupos([...grupos, { nombre: "", monto: "", oferta: "" }])}>+ Agregar grupo</button>{" "}
          {JSON.stringify(grupos) !== JSON.stringify(l.grupos || []) && <button className="btn btn-primary btn-sm" onClick={() => guardar({ grupos }, "✓ Grupos guardados")}>Guardar grupos</button>}</span>
      </div>
    </div>

    {(a.criterios || []).length > 0 && <div className="fl-seccion"><h4>🏁 Cuadro de evaluación</h4>
      {a.criterios.map((c, k) => <div key={k} className="fl-criterio">
        <div className="fl-crit-nom"><b>{c.criterio}</b>{c.detalle && <div className="mini">{c.detalle}</div>}</div>
        <div className="fl-crit-barra"><div style={{ width: `${Math.min(100, Number(c.peso) || 0)}%` }} /></div>
        <b className="fl-crit-peso">{c.peso != null ? `${c.peso}%` : "—"}</b>
      </div>)}
    </div>}

    {(a.plazo_entrega || a.vigencia_oferta || a.forma_pago || a.adjudicacion || (a.garantias || []).length > 0) && <div className="fl-seccion"><h4>📄 Condiciones</h4>
      <div className="fl-condiciones">
        {a.plazo_entrega && <div><span>Plazo de entrega</span><b>{a.plazo_entrega}</b></div>}
        {a.vigencia_oferta && <div><span>Vigencia de la oferta</span><b>{a.vigencia_oferta}</b></div>}
        {a.forma_pago && <div><span>Forma de pago</span><b>{a.forma_pago}</b></div>}
        {a.adjudicacion && <div><span>Adjudicación</span><b>{a.adjudicacion}</b></div>}
        {(a.garantias || []).map((g, k) => <div key={k}><span>Garantía · {g.tipo}</span><b>{g.monto || "—"}</b>{g.detalle && <em>{g.detalle}</em>}</div>)}
      </div></div>}

    {(a.fechas || []).length > 0 && <div className="fl-seccion"><h4>📅 Fechas</h4><div className="fl-condiciones">{a.fechas.map((f, k) => <div key={k}><span>{f.hito}</span><b>{f.fecha}</b></div>)}</div></div>}
    {(l.preguntas || []).length > 0 && <div className="fl-seccion"><h4>❓ Preguntas y respuestas ({l.preguntas.length})</h4><Preguntas lista={l.preguntas} /></div>}

    <div className="que-hacer-ahora" style={{ borderColor: "rgba(47,158,140,.6)", background: "rgba(47,158,140,.08)" }}>
      <span className="qha-ico">🧾</span>
      <div className="qha-txt"><h4 style={{ color: "#1f6b5f" }}>¿Vamos a participar?</h4><div className="mini">Pasa a preparar la oferta: empresa, documentos, anexos y lo que falta antes de postular.</div></div>
      <button className="btn btn-primary" onClick={onParticipar}>Preparar la oferta →</button>
    </div>
  </>;
}

// --- 3 · Participar: empresa, documentos (completos y pendientes), documentos de la empresa, anexos y datos ---
function EtapaParticipar({ l, archivos, notify, guardar, recargar, pendientes }) {
  const docs = l.documentos || [];
  const [nuevo, setNuevo] = useState("");
  const subirPara = useRef(null);
  const [subiendo, setSubiendo] = useState(null);
  const setDocs = (xs, aviso) => guardar({ documentos: xs }, aviso);
  const cambiar = (k, cambios) => setDocs(docs.map((d, j) => (j === k ? { ...d, ...cambios } : d)));
  const cod = encodeURIComponent(l.codigo);
  // Subir a una fila: el sistema lo revisa (¿es este documento?, ¿a nombre de la empresa?, ¿vigente?)
  const subirDoc = async (k, file) => {
    if (!file) return;
    setSubiendo(k);
    try {
      const { propuestas } = await subirVarios(`/mercado-publico/licitaciones/${cod}/documentos/revisar`, [file], { fila: String(k) });
      const p = propuestas[0];
      await setDocs(docs.map((d, j) => (j === k ? { ...d, listo: true, archivo: { tipo: "ficha", id: p.archivo.id, nombre: p.archivo.nombre }, revision: p.revision || null, nota: null } : d)),
        p.revision?.estado === "revisar" ? null : `✓ «${docs[k].doc}» listo`);
      if (p.revision?.estado === "revisar") notify(`⚠ «${docs[k].doc}»: ${p.revision.motivo}`, "danger");
      await recargar();
    } catch (e) { notify(e.message, "danger"); } finally { setSubiendo(null); }
  };
  // Subir varios de una vez: el sistema propone a qué fila va cada uno; la persona confirma
  const varios = useRef(null);
  const [propuestas, setPropuestas] = useState(null);
  const [ocupado, setOcupado] = useState("");
  const subirVariosDocs = async (files) => {
    if (!files?.length) return;
    setOcupado("Leyendo y revisando los documentos…");
    try { const r = await subirVarios(`/mercado-publico/licitaciones/${cod}/documentos/revisar`, files); setPropuestas(r.propuestas); }
    catch (e) { notify(e.message, "danger"); } finally { setOcupado(""); if (varios.current) varios.current.value = ""; }
  };
  const aplicarPropuestas = async () => {
    const xs = docs.map((d) => ({ ...d }));
    let n = 0;
    for (const p of propuestas) if (p.fila != null && xs[p.fila]) { xs[p.fila] = { ...xs[p.fila], listo: true, archivo: { tipo: "ficha", id: p.archivo.id, nombre: p.archivo.nombre }, revision: p.revision || null, nota: null }; n++; }
    setPropuestas(null);
    await setDocs(xs, `✓ ${n} documento(s) asignados`);
    await recargar();
  };
  const revisarTodo = async () => {
    setOcupado("Revisando los documentos adjuntos…");
    try { const r = await api(`/mercado-publico/licitaciones/${cod}/documentos/revisar-todos`, { method: "POST" }); const malos = r.documentos.filter((d) => d.revision?.estado === "revisar").length;
      notify(malos ? `⚠ ${malos} documento(s) para revisar: mira el detalle en rojo` : `✓ ${r.revisados} documento(s) revisados: todo en orden`, malos ? "danger" : undefined); await recargar(); }
    catch (e) { notify(e.message, "danger"); } finally { setOcupado(""); }
  };
  const rellenar = async (archivoId, empresa) => {
    setOcupado("Rellenando el anexo con los datos de la empresa y la cotización…");
    try {
      const r = await api(`/mercado-publico/archivos/${archivoId}/rellenar`, { method: "POST", body: empresa ? { empresa } : {} });
      const firma = r.firmado ? ` y firmado por ${r.representante}` : r.pide_avanzada ? " (sin firma: las bases piden firma electrónica avanzada)" : " (no se encontró dónde firmar: fírmalo a mano)";
      notify(r.faltantes.length ? `🤖 Anexo rellenado${firma}. Falta completar a mano: ${r.faltantes.join("; ")}` : `🤖 Anexo rellenado${firma}: revísalo antes de subirlo`, r.faltantes.length || !r.firmado ? "danger" : undefined);
      if (r.datos_vacios?.length) notify(`Faltan datos de la empresa: ${r.datos_vacios.join(", ")}. Complétalos abajo en «Datos de la empresa» y vuelve a rellenar.`, "danger");
      await recargar();
    } catch (e) { notify(e.message, "danger"); } finally { setOcupado(""); }
  };
  const empresasRellenar = l.empresa_postula === "ambas" ? ["kenott", "tactics"] : l.empresa_postula ? [l.empresa_postula] : [];
  const BotonRellenar = ({ id }) => !empresasRellenar.length ? <span className="mini">elige la empresa para rellenar</span>
    : empresasRellenar.map((e) => <button key={e} className="btn btn-primary btn-sm" disabled={!!ocupado} title="Completa el anexo con los datos de la empresa y de la cotización, y lo firma con la firma del representante legal (la de las cotizaciones). Lo que no sepa queda en amarillo" onClick={() => rellenar(id, empresasRellenar.length > 1 ? e : null)}>🤖 Rellenar y firmar{empresasRellenar.length > 1 ? ` ${NOMBRE_EMP[e]}` : ""}</button>);
  const completos = docs.filter((d) => d.listo || d.origen === "registro");
  const inadm = pendientes.filter((d) => d.inadmisible);
  const anexos = archivos.filter((x) => x.tipo === "anexo");
  return <>
    <div className="fl-seccion"><h4>🏢 Empresa que postula</h4>
      <div className="chips">{EMPRESAS.map(([v, t]) => <button key={v} className={`chip ${l.empresa_postula === v ? "activo" : ""}`} onClick={() => guardar({ empresa_postula: v }, `✓ Postula ${t}: se marcaron los documentos que la empresa ya tiene`)}>{t}</button>)}</div>
      {l.empresa_postula === "ambas" && <div className="mini">Postulan las dos empresas: cada una necesita sus propios documentos.</div>}
    </div>

    <div className="fl-seccion"><h4>📑 Documentos de la oferta <span className="mini">· {completos.length} de {docs.length} listos</span></h4>
      <div className="fl-acciones-docs">
        <input ref={varios} type="file" multiple style={{ display: "none" }} onChange={(e) => subirVariosDocs(e.target.files)} />
        <button className="btn btn-primary btn-sm" disabled={!!ocupado || !docs.length} onClick={() => varios.current?.click()}>⬆ Subir varios documentos</button>
        <button className="btn btn-ghost btn-sm" disabled={!!ocupado || !docs.some((d) => d.archivo)} onClick={revisarTodo}>🔎 Revisar documentos</button>
        <button className="btn btn-ghost btn-sm" disabled={!docs.some((d) => d.archivo)} onClick={() => descargar(`/mercado-publico/licitaciones/${cod}/carpeta`, `Oferta_${l.codigo}.zip`).catch((e) => notify(e.message, "danger"))}>📦 Descargar carpeta de la oferta</button>
      </div>
      {ocupado && <div className="aviso"><span className="spinner"></span>{ocupado} puede tardar 1 minuto.</div>}
      <div className="calido-chips" style={{ marginBottom: 8 }}>
        <span className="estado estado-ok">✓ {completos.length} completo(s)</span>
        <span className={`estado ${pendientes.length ? "estado-warn" : "estado-ok"}`}>⏳ {pendientes.length} pendiente(s)</span>
        {inadm.length > 0 && <span className="estado estado-danger">⚠ {inadm.length} dejan la oferta inadmisible si faltan</span>}
        {pendientes.some(sumaPuntos) && <span className="estado estado-danger">⭐ Falta {pendientes.filter(sumaPuntos).map((d) => d.doc).join(", ")}: suma puntaje</span>}
      </div>
      {!docs.length && <div className="mini">Sube las bases en «Trabajar» para traer la lista de documentos, o agrégalos a mano.</div>}
      <input ref={subirPara} type="file" style={{ display: "none" }} onChange={(e) => { const k = Number(subirPara.current.dataset.k); subirDoc(k, e.target.files[0]); e.target.value = ""; }} />
      {docs.map((d, k) => <div key={k} className={`fl-doc ${d.listo || d.origen === "registro" ? "listo" : faltaDoc(d) ? "falta" : ""}`}>
        <label className="fl-doc-check"><input type="checkbox" checked={!!d.listo} onChange={(e) => cambiar(k, { listo: e.target.checked })} /></label>
        <div className="fl-doc-txt">
          <div className="calido-nom">{d.doc}</div>
          <div className="calido-meta">
            <span className="estado estado-neutral">{TIPO_DOC[d.tipo] || d.tipo}</span>
            {d.obligatorio ? <span className="estado estado-info">Obligatorio</span> : <span className="estado estado-neutral">Opcional</span>}
            {d.inadmisible && <span className="estado estado-danger">Inadmisible si falta</span>}
            {sumaPuntos(d) && <span className="estado estado-warn">⭐ Suma puntaje</span>}
            {d.anexo && <span className="estado estado-warn">Anexo para rellenar</span>}
            {d.archivo && <button className="link mini" onClick={() => d.archivo.tipo === "empresa" ? ver(`/empresa/documentos/${d.archivo.ids[0]}/archivo?ver=1`, d.archivo.nombre) : ver(`/mercado-publico/archivos/${d.archivo.id}?ver=1`, d.archivo.nombre)}>📄 {d.archivo.tipo === "empresa" ? `de la empresa: ${d.archivo.nombre}` : d.archivo.nombre}</button>}
          </div>
          {d.detalle && <div className="mini">{d.detalle}</div>}
          {d.plantilla && <div className="fl-plantilla">📝 Formulario del organismo: <button className="link mini" onClick={() => ver(`/mercado-publico/archivos/${d.plantilla.id}?ver=1`, d.plantilla.nombre)}>{d.plantilla.nombre}</button> <BotonRellenar id={d.plantilla.id} /></div>}
          {d.revision && <div className={`fl-revision ${d.revision.estado}`}>{d.revision.estado === "ok" ? "✓ Revisado" : d.revision.estado === "firmar" ? "✍ Falta firmar" : "⚠ Revisar"}: {d.revision.motivo}{d.revision.vence ? ` · vence ${fecha(d.revision.vence)}` : ""}</div>}
          {d.nota && !d.revision && <div className="mini">{d.nota}</div>}
          <div className="fl-doc-origen">
            <button className={`chip ${d.origen !== "registro" ? "activo" : ""}`} onClick={() => cambiar(k, { origen: "subir" })}>Subir con la oferta</button>
            <button className={`chip ${d.origen === "registro" ? "activo" : ""}`} title="Solo si las bases dicen que lo toman del Registro de Proveedores" onClick={() => cambiar(k, { origen: "registro" })}>Lo toma del Registro</button>
            {d.origen === "registro" && <span className="mini">· revisa que esté vigente en el Registro</span>}
          </div>
        </div>
        <div className="fl-doc-acc">
          <button className="btn btn-ghost btn-sm" disabled={subiendo === k} onClick={() => { subirPara.current.dataset.k = k; subirPara.current.click(); }}>{subiendo === k ? "Subiendo…" : d.archivo ? "Cambiar archivo" : "⬆ Subir"}</button>
          <button className="link mini" onClick={async () => { if (await confirmar(`¿Quitar «${d.doc}» de la lista?`, { boton: "Quitar" })) setDocs(docs.filter((_, j) => j !== k)); }}>quitar</button>
        </div>
      </div>)}
      <div className="pago-form" style={{ marginTop: 6 }}>
        <input value={nuevo} placeholder="Otro documento que piden las bases" onChange={(e) => setNuevo(e.target.value)} />
        <button className="btn btn-ghost btn-sm" disabled={!nuevo.trim()} onClick={() => { setDocs([...docs, { doc: nuevo.trim(), tipo: "administrativo", obligatorio: true, inadmisible: false, origen: "subir", listo: false }]); setNuevo(""); }}>+ Agregar</button>
      </div>
      <div className="mini" style={{ marginTop: 6 }}>Ante la duda, <b>súbelo con la oferta</b> aunque esté en el escritorio de la empresa: si las bases lo piden adjunto y no va, la oferta puede quedar inadmisible.</div>
    </div>

    {anexos.length > 0 && <div className="fl-seccion"><h4>📎 Anexos para rellenar</h4>
      {anexos.map((x) => <div key={x.id} className="fl-archivo"><span>📎 {x.nombre_archivo}{docs.some((d) => d.plantilla?.id === x.id) ? <span className="mini"> · en la lista: «{docs.find((d) => d.plantilla?.id === x.id).doc}»</span> : null}</span>
        <span style={{ display: "flex", gap: 6, alignItems: "center" }}><button className="link mini" onClick={() => ver(`/mercado-publico/archivos/${x.id}?ver=1`, x.nombre_archivo)}>ver / descargar</button> <BotonRellenar id={x.id} /></span></div>)}
      <div className="mini">🤖 Rellenar y firmar completa el Word o Excel con los datos de la empresa y de la cotización (precios y plazo), pone la firma del representante legal (la misma de las cotizaciones) y lo deja cargado en su fila. Lo que no sepa queda marcado en amarillo como [COMPLETAR]. Si las bases piden firma electrónica avanzada, no firma y avisa.</div>
    </div>}

    {propuestas && <Modal titulo="// ¿A qué documento corresponde cada archivo?" onClose={() => setPropuestas(null)} ancho={760}
      footer={<><button className="btn btn-ghost" onClick={() => setPropuestas(null)}>Cancelar</button><button className="btn btn-primary" onClick={aplicarPropuestas}>Asignar {propuestas.filter((p) => p.fila != null).length} documento(s)</button></>}>
      <div className="mini" style={{ marginBottom: 8 }}>El sistema leyó cada archivo y propone su fila. Cámbiala si no corresponde.</div>
      {propuestas.map((p, i) => <div key={p.archivo.id} className="fl-doc" style={{ alignItems: "flex-start" }}>
        <div className="fl-doc-txt"><div className="calido-nom">📄 {p.archivo.nombre}</div>
          {p.revision?.que_es && <div className="mini">Es: {p.revision.que_es}{p.revision.a_nombre_de ? ` · a nombre de ${p.revision.a_nombre_de}` : ""}{p.revision.vence ? ` · vence ${fecha(p.revision.vence)}` : ""}</div>}
          {p.revision && <div className={`fl-revision ${p.revision.estado}`}>{p.revision.estado === "ok" ? "✓" : "⚠"} {p.revision.motivo}</div>}
          <select value={p.fila ?? ""} onChange={(e) => setPropuestas(propuestas.map((x, j) => (j === i ? { ...x, fila: e.target.value === "" ? null : Number(e.target.value) } : x)))} style={{ marginTop: 4, maxWidth: "100%" }}>
            <option value="">— No asignar —</option>
            {docs.map((d, k) => <option key={k} value={k}>{d.doc}{d.archivo ? " (reemplaza el actual)" : ""}</option>)}
          </select>
        </div>
      </div>)}
    </Modal>}

    {l.empresa_postula && <DocumentosEmpresa empresas={l.empresa_postula === "ambas" ? ["kenott", "tactics"] : [l.empresa_postula]} notify={notify} onCambio={() => guardar({ documentos: docs })} />}
    {l.empresa_postula && (l.empresa_postula === "ambas" ? ["kenott", "tactics"] : [l.empresa_postula]).map((e) => <DatosEmpresa key={e} empresa={e} notify={notify} />)}
  </>;
}

// Documentos guardados de la empresa (se suben una vez y se usan en todas las licitaciones)
function DocumentosEmpresa({ empresas, notify, onCambio }) {
  const [lista, setLista] = useState(null);
  const [form, setForm] = useState({ empresa: empresas[0], nombre: "", vence: "" });
  const archivo = useRef(null);
  const [subiendo, setSubiendo] = useState(false);
  const cargar = useCallback(() => api("/empresa/documentos").then(setLista).catch((e) => notify(e.message, "danger")), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { setForm((f) => ({ ...f, empresa: empresas.includes(f.empresa) ? f.empresa : empresas[0] })); }, [empresas.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const hoy = hoyChile();
  const subir = async () => {
    const f = archivo.current?.files?.[0];
    if (!form.nombre.trim() || !f) return notify("Escribe qué documento es y elige el archivo", "danger");
    setSubiendo(true);
    try { await subirUno("/empresa/documentos", f, form); notify(`✓ ${form.nombre} de ${NOMBRE_EMP[form.empresa]} guardado: sirve para todas las licitaciones`); setForm({ ...form, nombre: "", vence: "" }); archivo.current.value = ""; await cargar(); onCambio?.(); }
    catch (e) { notify(e.message, "danger"); } finally { setSubiendo(false); }
  };
  const borrar = async (d) => { if (!(await confirmar(`¿Borrar «${d.nombre}» de ${NOMBRE_EMP[d.empresa]}?`, { boton: "Borrar", peligro: true }))) return; try { await api(`/empresa/documentos/${d.id}`, { method: "DELETE" }); cargar(); } catch (e) { notify(e.message, "danger"); } };
  return <div className="fl-seccion"><h4>🗂 Documentos guardados de la empresa</h4>
    {!lista ? <Cargando /> : empresas.map((e) => { const xs = lista.filter((d) => d.empresa === e); return <div key={e} style={{ marginBottom: 8 }}>
      <div className="mini" style={{ fontWeight: 700, marginBottom: 4 }}>{NOMBRE_EMP[e]} · {xs.length} documento(s)</div>
      {!xs.length ? <div className="mini">Aún no tiene documentos guardados.</div> : xs.map((d) => <div key={d.id} className="fl-archivo">
        <span>📄 {d.nombre} {d.vence && <span className={`estado ${d.vence < hoy ? "estado-danger" : d.vence === hoy ? "estado-warn" : "estado-neutral"}`}>{d.vence < hoy ? "vencido" : d.vence === hoy ? "vence hoy" : "vence"} {fecha(d.vence)}</span>}</span>
        <span><button className="link mini" onClick={() => ver(`/empresa/documentos/${d.id}/archivo?ver=1`, d.nombre_archivo)}>ver</button> · <button className="link mini" onClick={() => borrar(d)}>borrar</button></span>
      </div>)}
    </div>; })}
    <div className="fl-grupo" style={{ gridTemplateColumns: empresas.length > 1 ? "auto 2fr 1fr 2fr auto" : "2fr 1fr 2fr auto" }}>
      {empresas.length > 1 && <select value={form.empresa} onChange={(e) => setForm({ ...form, empresa: e.target.value })}>{empresas.map((e) => <option key={e} value={e}>{NOMBRE_EMP[e]}</option>)}</select>}
      <input list="docs-empresa-sug" value={form.nombre} placeholder="Qué documento es (ej. Patente comercial)" onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
      <input type="date" value={form.vence} title="Vence (opcional)" onChange={(e) => setForm({ ...form, vence: e.target.value })} />
      <input ref={archivo} type="file" />
      <button className="btn btn-primary btn-sm" disabled={subiendo} onClick={subir}>{subiendo ? "Subiendo…" : "Guardar"}</button>
    </div>
    <datalist id="docs-empresa-sug">{SUGERENCIAS_DOC.map((s) => <option key={s} value={s} />)}</datalist>
    <div className="mini">Ejemplos: patente comercial (solo Kenott), reglamento Ley Karin y programa de integridad (las dos), certificado de vigencia. Al elegir la empresa, se marcan solos en la lista de documentos.</div>
  </div>;
}

// Datos de la empresa para rellenar anexos (con botón copiar)
function DatosEmpresa({ empresa, notify }) {
  const [d, setD] = useState(null);
  const [editar, setEditar] = useState(false);
  useEffect(() => { api(`/empresa/datos/${empresa}`).then((x) => { setD(x); if (!Object.values(x || {}).some(Boolean)) setEditar(true); }).catch((e) => notify(e.message, "danger")); }, [empresa]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  const copiar = (v) => { try { navigator.clipboard.writeText(v); notify("✓ Copiado"); } catch { notify("No se pudo copiar", "danger"); } };
  const guardar = async () => { try { setD(await api(`/empresa/datos/${empresa}`, { method: "PUT", body: d })); setEditar(false); notify(`✓ Datos de ${NOMBRE_EMP[empresa]} guardados`); } catch (e) { notify(e.message, "danger"); } };
  return <div className="fl-seccion"><h4>🪪 Datos de {NOMBRE_EMP[empresa]} para los anexos
    <button className="link mini" style={{ marginLeft: 8 }} onClick={() => (editar ? guardar() : setEditar(true))}>{editar ? "Guardar" : "editar"}</button></h4>
    <div className="fl-datos">{DATOS.map(([k, t]) => <div key={k}>
      <span>{t}</span>
      {editar ? <input value={d[k] || ""} onChange={(e) => setD({ ...d, [k]: e.target.value })} />
        : <b>{d[k] || <em className="mini">—</em>}{d[k] && <button className="link mini" onClick={() => copiar(d[k])} title="Copiar"> ⧉</button>}</b>}
    </div>)}</div>
  </div>;
}
