// Vista previa del PDF de una cotización antes de descargarla o finalizarla, con el papel (Carta u Oficio).
// cargar(papel) → Response del PDF. botones(papel) → los botones del pie (descargar, finalizar, etc.).
import { useEffect, useState } from "react";
import { Modal } from "./ui";

export const PAPELES = [["carta", "Carta"], ["oficio", "Oficio"]];
const PAPEL_KEY = "papel_cotizacion";
export const papelGuardado = () => { try { return localStorage.getItem(PAPEL_KEY) === "oficio" ? "oficio" : "carta"; } catch { return "carta"; } };

export default function VistaPrevia({ titulo, cargar, botones, onClose }) {
  const [papel, setPapel] = useState(papelGuardado());
  const [url, setUrl] = useState(null);
  const [error, setError] = useState("");
  const [grande, setGrande] = useState(false); // pantalla completa para leer el detalle
  useEffect(() => {
    let vivo = true; let u = null;
    setUrl(null); setError("");
    try { localStorage.setItem(PAPEL_KEY, papel); } catch { /* sin almacenamiento */ }
    cargar(papel).then(async (res) => {
      if (!res.ok) { let m = `Error ${res.status}`; try { m = (await res.json()).error || m; } catch { /* binario */ } throw new Error(m); }
      u = URL.createObjectURL(new Blob([await res.blob()], { type: "application/pdf" }));
      if (vivo) setUrl(u);
    }).catch((e) => vivo && setError(e.message));
    return () => { vivo = false; if (u) URL.revokeObjectURL(u); };
  }, [papel]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal titulo={`// Vista previa · ${titulo}`} onClose={onClose} ancho={grande ? "98vw" : 900}
      footer={<>{botones(papel)}</>}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <span className="mini"><strong>Papel:</strong></span>
        {PAPELES.map(([v, t]) => <button key={v} className={`btn btn-sm ${papel === v ? "btn-primary" : "btn-ghost"}`} onClick={() => setPapel(v)}>{t}</button>)}
        <span className="mini">Si le falta poco, se ajusta solo a una hoja. Oficio da más filas por hoja (si se imprime en carta, se reduce).</span>
        <button className={`btn btn-sm ${grande ? "btn-primary" : "btn-ghost"}`} title="Ver la cotización en grande (a lo ancho de la pantalla)" onClick={() => setGrande(!grande)}>{grande ? "⤡ Achicar" : "⛶ Ampliar"}</button>
        {url && <a className="link mini" href={url} target="_blank" rel="noreferrer">Abrir en otra pestaña ↗</a>}
      </div>
      {error ? <div className="aviso" style={{ color: "var(--danger)" }}>{error}</div>
        : !url ? <div className="mini"><span className="spinner"></span> Armando la vista previa…</div>
        : <iframe key={grande ? "g" : "n"} title="Vista previa" src={`${url}#view=FitH`} style={{ width: "100%", height: grande ? "calc(100vh - 230px)" : "70vh", border: "1px solid var(--border)", borderRadius: 6, background: "white" }} />}
    </Modal>
  );
}
