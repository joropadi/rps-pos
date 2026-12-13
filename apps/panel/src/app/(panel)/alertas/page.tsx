import { exigir } from '@/lib/acceso';
import { intentar } from '@/lib/central';
import { fechaHora } from '@/lib/formato';
import { operacion } from '@/lib/operacion';
import { Aviso } from '../encabezado';
import { AtenderAlerta } from '../operacion-ui';

const NIVEL = { critica: ['bad', 'Crítica'], advertencia: ['warn', 'Advertencia'], info: ['ok', 'Aviso'] } as const;
const TIPO: Record<string, string> = {
  caja_sin_conexion: 'Caja sin conexión',
  contingencia: 'Contingencia DTE',
  diferencias_sin_revisar: 'Diferencias sin revisar',
  parqueo_lleno: 'Parqueo lleno',
  turno_largo: 'Turno muy largo',
  convenio_por_vencer: 'Convenio por vencer',
  abono_por_vencer: 'Abono por vencer',
  abono_vencido: 'Abono vencido sin renovar',
};

export default async function Alertas() {
  await exigir('alertas');
  const { datos, error } = await intentar(() => operacion.alertas(7));
  const activas = datos?.alertas.filter((a) => !a.resueltaEn) ?? [];
  const resueltas = datos?.alertas.filter((a) => a.resueltaEn) ?? [];
  const n = datos?.notificacion;
  return (
    <>
      <h1>Alertas</h1>
      <p className="sub">Se revisan cada minuto: caja sin conexión más de 10 min, contingencia de más de 24 h, diferencias sin revisar después de 24 h, parqueo lleno y turnos abiertos más de 14 h</p>
      <Aviso error={error} />
      {n && (
        <p className="sub">
          Aviso por correo: {n.correo ? `activo para ${n.destinatarios} destinatario(s)` : 'no configurado (variables SMTP y ALERTAS_CORREOS de la central)'} · WhatsApp: {n.whatsapp}
        </p>
      )}
      <div className="card scroll" style={{ marginBottom: 16 }}>
        <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Activas ({activas.length})</h3>
        <table>
          <thead><tr><th>Nivel</th><th>Tipo</th><th>Parqueo</th><th>Detalle</th><th>Desde</th><th>Atención</th></tr></thead>
          <tbody>
            {activas.length ? activas.map((a) => (
              <tr key={a.id}>
                <td><span className={`tag ${NIVEL[a.nivel][0]}`}>{NIVEL[a.nivel][1]}</span></td>
                <td>{TIPO[a.tipo] ?? a.tipo}</td>
                <td>{a.parqueo ?? 'Todos'}</td>
                <td style={{ maxWidth: 420 }}>{a.mensaje}{a.notificada && <small style={{ color: 'var(--mut)' }}> · notificada por correo</small>}</td>
                <td>{fechaHora(a.creadaEn)}</td>
                <td>{a.atendidaPor ? <span title={a.comentario ?? undefined}><span className="tag ok">Atendida</span> <small>{a.atendidaPor}: {a.comentario}</small></span> : <AtenderAlerta id={a.id} />}</td>
              </tr>
            )) : <tr><td colSpan={6} className="empty">Sin alertas activas.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card scroll">
        <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Resueltas en los últimos 7 días ({resueltas.length})</h3>
        <table>
          <thead><tr><th>Tipo</th><th>Parqueo</th><th>Detalle</th><th>Desde</th><th>Resuelta</th><th>Atendida por</th></tr></thead>
          <tbody>
            {resueltas.length ? resueltas.map((a) => (
              <tr key={a.id}><td>{TIPO[a.tipo] ?? a.tipo}</td><td>{a.parqueo ?? 'Todos'}</td><td style={{ maxWidth: 420 }}>{a.mensaje}</td><td>{fechaHora(a.creadaEn)}</td><td>{fechaHora(a.resueltaEn!)}</td><td>{a.atendidaPor ? `${a.atendidaPor}: ${a.comentario}` : '—'}</td></tr>
            )) : <tr><td colSpan={6} className="empty">Sin alertas resueltas en los últimos 7 días.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
