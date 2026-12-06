import { useState, useEffect } from "react";
import { authFetch, API_URL } from "./lib";

// Visor de archivos dentro del sistema: fotos (zoom y girar) y PDF se ven sin descargar; con 🖨 Imprimir y ↓ Descargar.
// Se abre desde cualquier parte con verArchivo(path, nombre) o verArchivo([{ path, nombre }, ...], indice).
export function verArchivo(path, nombre, indice = 0) {
  const lista = Array.isArray(path) ? path : [{ path, nombre }];
  window.dispatchEvent(new CustomEvent("ver-archivo", { detail: { lista, indice: Array.isArray(path) ? Number(nombre) || 0 : indice } }));
}

const tipoDe = (mime, nombre) => {
  const n = String(nombre || "").toLowerCase();
  if (/^image\//.test(mime) || /\.(jpe?g|png|webp|gif|heic)$/.test(n)) return "imagen";
  if (/pdf/.test(mime) || n.endsWith(".pdf")) return "pdf";
  return "otro";
};

export default function VisorGlobal() {
  const [abierto, setAbierto] = useState(null); // { lista, indice }
  const [doc, setDoc] = useState(null); // { url, tipo, nombre, error }
  const [zoom, setZoom] = useState(1);
  const [giro, setGiro] = useState(0);
  useEffect(() => {
    const f = (e) => setAbierto(e.detail);
    window.addEventListener("ver-archivo", f);
    return () => window.removeEventListener("ver-archivo", f);
  }, []);
  const actual = abierto ? abierto.lista[abierto.indice] : null;
  useEffect(() => {
    if (!actual) return undefined;
    let url = null; let vivo = true;
    setDoc(null); setZoom(1); setGiro(0);
    (async () => {
      try {
        const r = await authFetch(`${API_URL}/api${actual.path}`);
        if (!r.ok) throw new Error("No se pudo abrir el archivo");
        const blob = await r.blob();
        url = URL.createObjectURL(blob);
        if (vivo) setDoc({ url, tipo: tipoDe(blob.type, actual.nombre), nombre: actual.nombre || "archivo" });
      } catch (e) { if (vivo) setDoc({ error: e.message }); }
    })();
    return () => { vivo = false; if (url) setTimeout(() => URL.revokeObjectURL(url), 1000); };
  }, [actual?.path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!abierto) return undefined;
    const tecla = (e) => { if (e.key === "Escape") setAbierto(null); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [abierto]);
  if (!abierto) return null;
  const n = abierto.lista.length;
  const ir = (d) => setAbierto({ ...abierto, indice: (abierto.indice + d + n) % n });
  const descargar = () => { if (!doc?.url) return; const a = document.createElement("a"); a.href = doc.url; a.download = doc.nombre; a.click(); };
  const imprimir = () => {
    if (!doc?.url) return;
    const ifr = document.createElement("iframe");
    ifr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    document.body.appendChild(ifr);
    if (doc.tipo === "pdf") { ifr.src = doc.url; ifr.onload = () => { try { ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch { window.open(doc.url, "_blank"); } }; }
    else {
      const d = ifr.contentWindow.document;
      d.open(); d.write(`<html><head><title>${doc.nombre}</title><style>@page{margin:10mm}body{margin:0;text-align:center}img{max-width:100%;max-height:100vh;transform:rotate(${giro}deg)}</style></head><body><img src="${doc.url}" onload="setTimeout(function(){window.focus();window.print();},200)"></body></html>`); d.close();
    }
    setTimeout(() => ifr.remove(), 60000);
  };
  return (
    <div className="visor-fondo" onMouseDown={(e) => { window.__visorAbajo = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && window.__visorAbajo) setAbierto(null); window.__visorAbajo = false; }}>
      <div className="visor">
        <div className="visor-barra">
          <span className="visor-nombre" title={doc?.nombre}>{actual?.titulo || doc?.nombre || actual?.nombre || "Archivo"}{n > 1 ? ` · ${abierto.indice + 1} de ${n}` : ""}</span>
          {n > 1 && <><button className="btn btn-ghost btn-sm" onClick={() => ir(-1)}>‹</button><button className="btn btn-ghost btn-sm" onClick={() => ir(1)}>›</button></>}
          {doc?.tipo === "imagen" && <>
            <button className="btn btn-ghost btn-sm" title="Alejar" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}>−</button>
            <button className="btn btn-ghost btn-sm" title="Acercar" onClick={() => setZoom((z) => Math.min(4, z + 0.25))}>+</button>
            <button className="btn btn-ghost btn-sm" title="Girar" onClick={() => setGiro((g) => (g + 90) % 360)}>⟳</button>
          </>}
          {doc?.url && doc.tipo !== "otro" && <button className="btn btn-primary btn-sm" onClick={imprimir}>🖨 Imprimir</button>}
          {doc?.url && <button className="btn btn-ghost btn-sm" onClick={descargar}>↓ Descargar</button>}
          <button className="btn btn-ghost btn-sm" onClick={() => setAbierto(null)}>✕ Cerrar</button>
        </div>
        <div className="visor-cuerpo">
          {!doc ? <div className="mini" style={{ padding: 30 }}><span className="spinner"></span> Abriendo…</div>
            : doc.error ? <div className="aviso">{doc.error}</div>
            : doc.tipo === "imagen" ? <div className="visor-img"><img src={doc.url} alt={doc.nombre} style={{ transform: `scale(${zoom}) rotate(${giro}deg)` }} /></div>
            : doc.tipo === "pdf" ? <iframe title={doc.nombre} src={doc.url} className="visor-pdf" />
            : <div style={{ padding: 30, textAlign: "center" }}><div>{doc.nombre}</div><div className="mini" style={{ margin: "8px 0" }}>Este tipo de archivo no se puede ver dentro del sistema.</div><button className="btn btn-primary" onClick={descargar}>↓ Descargar</button></div>}
        </div>
      </div>
    </div>
  );
}
