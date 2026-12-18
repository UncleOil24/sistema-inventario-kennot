// Vista previa del PDF de una cotización antes de descargarla o finalizarla, con el papel (Carta u Oficio).
// cargar(papel) → Response del PDF. botones(papel) → los botones del pie (descargar, finalizar, etc.).
// Las páginas se dibujan como imagen ajustada al ancho de la ventana (pdf.js): se ve completa, sin barras ni zoom
// del visor del navegador. "Ampliar" la lleva a todo el ancho de la pantalla.
import { useEffect, useRef, useState } from "react";
import { Modal } from "./ui";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export const PAPELES = [["carta", "Carta"], ["oficio", "Oficio"]];
const PAPEL_KEY = "papel_cotizacion";
export const papelGuardado = () => { try { return localStorage.getItem(PAPEL_KEY) === "oficio" ? "oficio" : "carta"; } catch { return "carta"; } };

// Dibuja todas las páginas del PDF en el contenedor, al ancho disponible (nítidas en pantallas de alta densidad)
async function dibujarPaginas(datos, cont, hoja) {
  const pdf = await pdfjs.getDocument({ data: datos }).promise;
  cont.innerHTML = "";
  const ancho = cont.clientWidth || 800;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  for (let n = 1; n <= pdf.numPages; n++) {
    const pag = await pdf.getPage(n);
    const base = pag.getViewport({ scale: 1 });
    // Se dibuja al tamaño en que se verá (si no, al achicarse en pantalla se pone borrosa)
    const anchoVisible = hoja ? Math.min(ancho, ((window.innerHeight - 300) * base.width) / base.height) : ancho;
    const vp = pag.getViewport({ scale: (Math.max(anchoVisible, 300) / base.width) * Math.max(dpr, 1.5) });
    const c = document.createElement("canvas");
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    // "Hoja completa": la página entera cabe en la pantalla (sin bajar); si no, al ancho
    if (hoja) { c.style.maxHeight = "calc(100vh - 300px)"; c.style.width = "auto"; c.style.maxWidth = "100%"; c.style.margin = "0 auto 12px"; }
    else c.style.width = "100%";
    c.style.display = "block"; c.style.background = "white";
    c.style.boxShadow = "0 1px 4px rgba(0,0,0,.18)"; c.style.marginBottom = "12px";
    cont.appendChild(c);
    await pag.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
  }
  return pdf.numPages;
}

export default function VistaPrevia({ titulo, cargar, botones, onClose }) {
  const [papel, setPapel] = useState(papelGuardado());
  const [datos, setDatos] = useState(null); // bytes del PDF
  const [url, setUrl] = useState(null);     // para "abrir en otra pestaña"
  const [error, setError] = useState("");
  const [grande, setGrande] = useState(false);
  const [paginas, setPaginas] = useState(0);
  const [hoja, setHoja] = useState(false);
  const cont = useRef(null);

  useEffect(() => {
    let vivo = true; let u = null;
    setDatos(null); setUrl(null); setError("");
    try { localStorage.setItem(PAPEL_KEY, papel); } catch { /* sin almacenamiento */ }
    cargar(papel).then(async (res) => {
      if (!res.ok) { let m = `Error ${res.status}`; try { m = (await res.json()).error || m; } catch { /* binario */ } throw new Error(m); }
      const buf = await res.arrayBuffer();
      u = URL.createObjectURL(new Blob([buf], { type: "application/pdf" }));
      if (vivo) { setUrl(u); setDatos(new Uint8Array(buf)); }
    }).catch((e) => vivo && setError(e.message));
    return () => { vivo = false; if (u) URL.revokeObjectURL(u); };
  }, [papel]); // eslint-disable-line react-hooks/exhaustive-deps

  // Redibuja al cargar, al ampliar/achicar y si cambia el tamaño de la ventana
  useEffect(() => {
    if (!datos || !cont.current) return undefined;
    let vivo = true, t = null;
    const pintar = () => dibujarPaginas(datos.slice(), cont.current, hoja).then((n) => vivo && setPaginas(n)).catch((e) => vivo && setError(`No se pudo mostrar: ${e.message}`));
    pintar();
    const alCambiar = () => { clearTimeout(t); t = setTimeout(pintar, 250); };
    window.addEventListener("resize", alCambiar);
    return () => { vivo = false; clearTimeout(t); window.removeEventListener("resize", alCambiar); };
  }, [datos, grande, hoja]);

  return (
    <Modal titulo={`// Vista previa · ${titulo}`} onClose={onClose} ancho={grande ? "98vw" : 1000}
      footer={<>{botones(papel)}</>}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <span className="mini"><strong>Papel:</strong></span>
        {PAPELES.map(([v, t]) => <button key={v} className={`btn btn-sm ${papel === v ? "btn-primary" : "btn-ghost"}`} onClick={() => setPapel(v)}>{t}</button>)}
        <button className={`btn btn-sm ${hoja ? "btn-primary" : "btn-ghost"}`} title="Ver la hoja entera en la pantalla, sin bajar (con totales)" onClick={() => setHoja(!hoja)}>📄 Hoja completa</button>
        <button className={`btn btn-sm ${grande ? "btn-primary" : "btn-ghost"}`} title="Ver la cotización a todo el ancho de la pantalla" onClick={() => setGrande(!grande)}>{grande ? "⤡ Achicar" : "⛶ Ampliar"}</button>
        {url && <a className="link mini" href={url} target="_blank" rel="noreferrer">Abrir en otra pestaña ↗</a>}
        {paginas > 1 && <span className="mini">{paginas} páginas</span>}
      </div>
      <div className="mini" style={{ marginBottom: 8 }}>Si le falta poco, se ajusta solo a una hoja. Oficio da más filas por hoja (si se imprime en carta, se reduce).</div>
      {error ? <div className="aviso" style={{ color: "var(--danger)" }}>{error}</div>
        : !datos ? <div className="mini"><span className="spinner"></span> Armando la vista previa…</div> : null}
      <div ref={cont} style={{ display: error || !datos ? "none" : "block", background: "#e9edf0", padding: 12, borderRadius: 6 }} />
    </Modal>
  );
}
