// Producción de Comercial (solo para gerencia): qué hizo cada usuario de Comercial (entró, cotizó, postuló,
// descartó, marcó ganadas/perdidas, siguió clientes) y los encargos que gerencia le dio, con su respuesta.
import { useState, useEffect, useCallback } from "react";
import { api } from "./lib";
import { Cargando, confirmar, pedirAComercial } from "./ui";

const CLASES = [
  ["entro", "Entradas", /^Entró/],
  ["cotizo", "Cotizaciones creadas", /^Creó la cotización/],
  ["postulo", "Postuladas", /^Postuló/],
  ["ganada", "Ganadas", /^Marcó Ganada/],
  ["perdida", "Perdidas", /^Marcó Perdida/],
  ["seguimiento", "Seguimientos", /^Hizo seguimiento/],
  ["descarto", "Descartadas", /^Descartó/],
  ["revisada", "Oportunidades revisadas/cotizadas", /^Marcó como (revisada|cotizada)/],
  ["encargo", "Respuestas a gerencia", /^Respondió a gerencia/],
];
const claseDe = (t) => (CLASES.find(([, , re]) => re.test(t || "")) || ["otro"])[0];
const PER = [["1", "Hoy"], ["7", "7 días"], ["30", "30 días"], ["90", "90 días"]];
const hora = (f) => new Date(f).toLocaleString("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function ActividadComercial({ notify, irA, inicial = true, dias: diasExt, onAbrir }) {
  const [abierto, setAbierto] = useState(inicial);
  const [verActividad, setVerActividad] = useState(false);
  const [dias, setDias] = useState(diasExt || "7");
  useEffect(() => { if (diasExt) setDias(diasExt); }, [diasExt]);
  const [filas, setFilas] = useState(null);
  const [encargos, setEncargos] = useState([]);
  const [filtro, setFiltro] = useState(null);
  const cargar = useCallback(async () => {
    try {
      const [a, e] = await Promise.all([api(`/encargos/actividad?rol=comercial&dias=${dias === "1" ? 1 : dias}`), api("/encargos")]);
      const hoy = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Santiago" });
      setFilas(dias === "1" ? a.filter((x) => new Date(x.fecha).toLocaleDateString("sv-SE", { timeZone: "America/Santiago" }) === hoy) : a);
      setEncargos(e.filter((x) => x.area === "comercial"));
    } catch (e) { notify(e.message, "danger"); }
  }, [dias]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (abierto) cargar(); }, [abierto, cargar]);
  const cuenta = (k) => (filas || []).filter((x) => claseDe(x.texto) === k).length;
  const lista = (filas || []).filter((x) => !filtro || claseDe(x.texto) === filtro);
  const pendientes = encargos.filter((x) => x.estado === "pendiente");
  const ir = (x) => { if (onAbrir) { onAbrir(x); return; } if (x.tipo === "cotizacion" && x.ref) irA("cotizaciones-buscar", x.ref); else if (x.tipo === "venta" && x.ref) irA("ventas", Number(x.ref)); else if (x.tipo === "licitacion" && x.ref) irA("licitaciones", x.ref); };
  const retirar = async (e) => { if (!(await confirmar("¿Retirar este encargo? Comercial deja de verlo.", { boton: "Retirar", peligro: true }))) return; try { await api(`/encargos/${e.id}`, { method: "DELETE" }); cargar(); } catch (err) { notify(err.message, "danger"); } };

  return <div className="panel">
    <div className="panel-titulo" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <span>💬 Mensajes con Comercial {pendientes.length > 0 && <span className="mini" style={{ color: "var(--warn)" }}>· {pendientes.length} sin hacer</span>}</span>
      <span style={{ display: "flex", gap: 6 }}>
        <button className="btn btn-primary btn-sm" onClick={async () => { if (await pedirAComercial({ notify })) cargar(); }}>✉ Nuevo mensaje a Comercial</button>
        <button className="btn btn-ghost btn-sm" onClick={() => setAbierto(!abierto)}>{abierto ? "Ocultar" : "Ver"}</button>
      </span>
    </div>
    {abierto && <>
      
      {encargos.length === 0 ? <div className="mini">Sin mensajes aún. Escribe con «✉ Nuevo mensaje a Comercial», o con 📌 en una cotización, oportunidad o venta.</div>
        : <table className="table table-compacta"><tbody>{encargos.slice(0, 40).map((e) => <tr key={e.id}>
          <td className="mini" style={{ whiteSpace: "nowrap" }}>{hora(e.createdAt)}</td>
          <td>{e.aviso ? <span>📝 <b>Aviso de Comercial</b></span> : e.mensaje}{e.referencia && <div className="mini">{e.referencia}</div>}</td>
          <td className="mini">{e.estado === "hecho" ? <span style={{ color: e.aviso ? "var(--text)" : "var(--success)" }}>{e.aviso ? "" : "✓ "}{e.respuesta}<div>{String(e.hecho_por || "").replace(/ \(.*\)$/, "")} · {hora(e.hecho_en)}</div></span> : <span style={{ color: "var(--warn)" }}>⏳ pendiente</span>}</td>
          <td style={{ whiteSpace: "nowrap" }}>{e.ref_id && <button className="link mini" onClick={() => ir({ tipo: e.tipo, ref: e.tipo === "cotizacion" ? ((e.referencia || "").match(/N° (\d+)/) || [])[1] : e.ref_id })}>abrir →</button>}
            {e.estado === "pendiente" && <button className="btn btn-ghost btn-sm" onClick={() => retirar(e)}>Retirar</button>}</td>
        </tr>)}</tbody></table>}
      <div style={{ marginTop: 12 }}><button className="btn btn-ghost btn-sm" onClick={() => setVerActividad(!verActividad)}>{verActividad ? "▾" : "▸"} Lo que hizo Comercial (entradas, cotizaciones, postulaciones, marcas)</button></div>
      {verActividad && <div style={{ marginTop: 8 }}>
      <div className="chips" style={{ marginBottom: 8 }}>{PER.map(([k, t]) => <button key={k} className={`chip ${dias === k ? "activo" : ""}`} onClick={() => setDias(k)}>{t}</button>)}</div>
      {!filas ? <Cargando /> : <>
        <div className="chips" style={{ marginBottom: 10 }}>
          <button className={`chip ${!filtro ? "activo" : ""}`} onClick={() => setFiltro(null)}>Todo {filas.length}</button>
          {CLASES.map(([k, t]) => cuenta(k) > 0 && <button key={k} className={`chip ${filtro === k ? "activo" : ""}`} onClick={() => setFiltro(filtro === k ? null : k)}>{t} {cuenta(k)}</button>)}
        </div>
        {lista.length === 0 ? <div className="mini">Comercial no registra movimientos en este período.</div> : <div className="table-wrap" style={{ maxHeight: 380, overflow: "auto" }}>
          <table className="table table-compacta"><tbody>{lista.map((x) => <tr key={x.id}>
            <td className="mini" style={{ whiteSpace: "nowrap" }}>{hora(x.fecha)}</td>
            <td className="mini">{String(x.usuario || "").replace(/ \(.*\)$/, "")}</td>
            <td>{x.texto}</td>
            <td>{x.tipo && x.ref && <button className="link mini" onClick={() => ir(x)}>abrir →</button>}</td>
          </tr>)}</tbody></table>
        </div>}
      </>}
      </div>}
      <div className="mini" style={{ marginTop: 6 }}>Solo cuenta lo que hacen los usuarios de Comercial (lo que haces tú desde gerencia no aparece).</div>
    </>}
  </div>;
}
