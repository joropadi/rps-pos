'use client';

import { Chart, registerables } from 'chart.js';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';

Chart.register(...registerables);

/** Lee un color de las variables CSS del tema activo. */
function colorCss(variable: string): string {
  const s = document.createElement('span');
  s.style.color = `var(--${variable})`;
  s.style.display = 'none';
  document.body.appendChild(s);
  const c = getComputedStyle(s).color;
  s.remove();
  return c;
}

function useTema(): string {
  const [modo, setModo] = useState('light');
  useEffect(() => {
    const r = document.documentElement;
    const leer = () => setModo(r.dataset.mode ?? 'light');
    leer();
    const o = new MutationObserver(leer);
    o.observe(r, { attributes: true, attributeFilter: ['data-mode'] });
    return () => o.disconnect();
  }, []);
  return modo;
}

export interface Serie {
  nombre: string;
  valores: (number | null)[];
  color: 's1' | 's2' | 's3' | 's4' | 's5' | 's6';
}

/** Texto de un valor con su unidad (indicadores). */
const conUnidad = (v: number, unidad: string) =>
  unidad === 'USD' ? `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}` : `${Math.round(v * 10) / 10}${unidad === 'n' ? '' : unidad === '%' ? ' %' : ` ${unidad}`}`;

export function Grafico({ tipo, etiquetas, series, formato, unidad, meta, etiquetaMeta = 'Meta', alto }: {
  tipo: 'line' | 'bar';
  etiquetas: string[];
  series: Serie[];
  formato: 'dinero' | 'numero';
  /** Unidad del indicador (%, s, h, USD, n...): formatea ejes y etiquetas. */
  unidad?: string;
  /** Meta: se dibuja como línea punteada. */
  meta?: number | null;
  /** Nombre de la línea de referencia (por omisión, Meta). */
  etiquetaMeta?: string;
  alto?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const modo = useTema();
  useEffect(() => {
    if (!ref.current) return;
    const linea = colorCss('line');
    const mut = colorCss('mut');
    const fmt = (v: number) => (unidad ? conUnidad(v, unidad) : formato === 'dinero' ? `$${Math.round(v).toLocaleString('en-US')}` : String(Math.round(v * 10) / 10));
    const metaSet = meta === null || meta === undefined ? [] : [{ type: 'line' as const, label: etiquetaMeta, data: etiquetas.map(() => meta), borderColor: mut, backgroundColor: mut, borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 0 }];
    const g = new Chart(ref.current, {
      type: tipo,
      data: {
        labels: etiquetas,
        datasets: series.map((s) => {
          const c = colorCss(s.color);
          return tipo === 'line'
            ? { label: s.nombre, data: s.valores, borderColor: c, backgroundColor: c, borderWidth: 2, pointRadius: etiquetas.length < 3 || unidad ? (etiquetas.length > 40 ? 0 : 2.5) : 0, pointHoverRadius: 4, spanGaps: false }
            : { label: s.nombre, data: s.valores, backgroundColor: c, borderRadius: 4, borderSkipped: 'bottom' as const, maxBarThickness: 42 };
        }).concat(metaSet as never[]),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${unidad ? conUnidad(Number(c.parsed.y), unidad) : formato === 'dinero' ? `$${Number(c.parsed.y).toFixed(2)}` : c.parsed.y}` } } },
        scales: {
          x: { grid: { display: false }, ticks: { color: mut, maxRotation: 0, autoSkipPadding: 14 }, border: { color: linea } },
          y: { beginAtZero: true, grid: { color: linea }, ticks: { color: mut, maxTicksLimit: unidad ? 5 : undefined, callback: (v) => fmt(Number(v)) }, border: { display: false } },
        },
      },
    });
    return () => g.destroy();
  }, [tipo, etiquetas, series, formato, modo, unidad, meta, etiquetaMeta]);
  return (
    <>
      {series.length > 1 && (
        <div className="lg">
          {series.map((s) => (
            <span key={s.nombre}>
              <i style={{ background: `var(--${s.color})` }} />
              {s.nombre}
            </span>
          ))}
          {meta !== null && meta !== undefined && (
            <span>
              <i style={{ background: 'none', borderTop: '2px dashed var(--mut)', height: 0, alignSelf: 'center' }} />
              {etiquetaMeta} {conUnidad(meta, unidad ?? 'n')}
            </span>
          )}
        </div>
      )}
      <div className="cv" style={alto ? { height: alto } : undefined}>
        <canvas ref={ref} role="img" aria-label={series.map((s) => s.nombre).join(', ')} />
      </div>
    </>
  );
}

export function Filtros({
  periodos,
  parqueos,
  periodo,
  parqueo,
  cajeros,
  cajero,
  sinCajero,
  children,
}: {
  periodos: { valor: string; etiqueta: string }[];
  parqueos: { valor: string; etiqueta: string }[];
  periodo: string;
  parqueo: string;
  cajeros: string[];
  cajero: string;
  /** Reportes donde el cajero no aplica (por ejemplo, control de fugas). */
  sinCajero?: boolean;
  children?: ReactNode;
}) {
  const router = useRouter();
  const ruta = usePathname();
  const params = useSearchParams();
  const cambiar = (clave: string, valor: string) => {
    const p = new URLSearchParams(params.toString());
    if (valor) p.set(clave, valor);
    else p.delete(clave);
    router.push(`${ruta}?${p}`);
  };
  return (
    <div className="filters">
      <label className="fld">
        Período
        <select value={periodo} onChange={(e) => cambiar('periodo', e.target.value)}>
          {periodos.map((o) => (
            <option key={o.valor} value={o.valor}>{o.etiqueta}</option>
          ))}
        </select>
      </label>
      <label className="fld">
        Parqueo
        <select value={parqueo} onChange={(e) => cambiar('parqueo', e.target.value)}>
          {parqueos.map((o) => (
            <option key={o.valor} value={o.valor}>{o.etiqueta}</option>
          ))}
        </select>
      </label>
      {!sinCajero && <label className="fld">
        Cajero
        <select value={cajero} onChange={(e) => cambiar('cajero', e.target.value)}>
          <option value="">Todos los cajeros</option>
          {cajero && !cajeros.includes(cajero) && <option value={cajero}>{cajero}</option>}
          {cajeros.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </label>}
      {children}
    </div>
  );
}

export function CopiarCsv({ csv, filas }: { csv: string; filas: number }) {
  const [msg, setMsg] = useState('');
  return (
    <>
      <button
        className="btn"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(csv);
            setMsg(`${filas} filas copiadas`);
          } catch {
            setMsg('El navegador no permitió copiar');
          }
        }}
      >
        Copiar CSV
      </button>
      <span style={{ fontSize: 13, color: 'var(--mut)', paddingBottom: 12 }}>{msg}</span>
    </>
  );
}

const SOL = 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z';
const LUNA = 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z';

export function BotonTema() {
  const modo = useTema();
  const oscuro = modo === 'dark';
  return (
    <button
      className="sw"
      type="button"
      aria-label={oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
      onClick={() => {
        const m = oscuro ? 'light' : 'dark';
        document.documentElement.dataset.mode = m;
        try {
          localStorage.setItem('rps-mode', m);
        } catch {
          // sin almacenamiento
        }
      }}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d={oscuro ? SOL : LUNA} />
      </svg>
      <span>{oscuro ? 'Claro' : 'Oscuro'}</span>
    </button>
  );
}

const ICONOS: Record<string, string> = {
  ventas: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  ocupacion: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
  cierres: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  contingencia: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  fugas: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5"/>',
  libro: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  salud: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  factura: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
  documentos: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  clientes: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 11h6M19 8v6"/>',
  tarifas: '<path d="M3 12l9-9h7v7l-9 9z"/><circle cx="15.5" cy="8.5" r="1.5"/>',
  usuarios: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6"/>',
  parqueos: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M10 17V8h3a2.5 2.5 0 0 1 0 5h-3"/>',
  bitacora: '<path d="M12 8v4l3 3"/><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  'cierre-diario': '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4M8 15l3 3 5-6"/>',
  alertas: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  abonos: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
  cobros: '<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6v2M12 16v2"/>',
  mensual: '<path d="M4 4h16v16H4z"/><path d="M4 9h16M9 9v11M14 13h3M14 16h3"/>',
  camaras: '<path d="M3 7h3l2-3h8l2 3h3v13H3z"/><circle cx="12" cy="13" r="4"/>',
  tendencias: '<path d="M3 17l5-6 4 3 6-8 3 3"/><path d="M3 21h18"/>',
  indicadores: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  control: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  reglas: '<path d="M20 12l-8 8-9-9V4h7z"/><circle cx="7.5" cy="7.5" r="1.5"/><path d="M14 10l-4 4"/>',
};

const MENU = [
  ['Operación diaria', [['cierre-diario', 'Cierre diario'], ['cierres', 'Cierres de caja'], ['alertas', 'Alertas']]],
  ['Oficina', [['factura', 'Facturación detallada'], ['documentos', 'Documentos emitidos'], ['clientes', 'Clientes'], ['abonos', 'Abonados'], ['cobros', 'Cuentas por cobrar']]],
  ['Reportes', [['ventas', 'Panel de ventas'], ['ocupacion', 'Ocupación y horas pico'], ['contingencia', 'Contingencia DTE'], ['fugas', 'Control de fugas'], ['libro', 'Libro de ventas'], ['indicadores', 'Indicadores (KPIs)'], ['tendencias', 'Tablero de indicadores']]],
  ['Mensual', [['mensual', 'Cierre mensual e IVA'], ['control', 'Control de operación']]],
  ['Administración', [['tarifas', 'Tarifas'], ['reglas', 'Convenios y eventos'], ['usuarios', 'Usuarios'], ['parqueos', 'Parqueos'], ['camaras', 'Cámaras de placas'], ['bitacora', 'Bitácora'], ['salud', 'Estado del sistema']]],
] as const;

export function Menu({ permitidas }: { permitidas: string[] }) {
  const ruta = usePathname();
  const params = useSearchParams();
  // Conserva el periodo y el parqueo al cambiar de reporte.
  const q = params.toString() ? `?${params}` : '';
  return (
    <nav>
      {MENU.map(([grupo, todos]) => {
        const items = todos.filter(([id]) => permitidas.includes(id));
        return items.length ? (
        <div key={grupo}>
          <h4>{grupo}</h4>
          {items.map(([id, nombre]) => (
            <a key={id} href={`/${id}${q}`} className={ruta === `/${id}` ? 'on' : ''} aria-current={ruta === `/${id}` ? 'page' : undefined}>
              <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONOS[id] ?? '' }} />
              {nombre}
            </a>
          ))}
        </div>
        ) : null;
      })}
    </nav>
  );
}

const ICONO_DESCARGA = 'M12 3v12M7 10l5 5 5-5M4 19h16';

/** Botones de descarga del reporte con los filtros activos. */
export function Descargas({ reporte, consulta }: { reporte: string; consulta: string }) {
  const params = useSearchParams();
  const extra = ['tipo', 'usuario'].filter((k) => params.get(k)).map((k) => `&${k}=${encodeURIComponent(params.get(k)!)}`).join('');
  const href = (formato: 'pdf' | 'xlsx') => `/exportar/${reporte}?${consulta}${extra}&formato=${formato}`;
  return (
    <div className="descargas">
      {(['pdf', 'xlsx'] as const).map((f) => (
        <a key={f} className="btn" href={href(f)} download>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={ICONO_DESCARGA} />
          </svg>
          {f === 'pdf' ? 'Descargar PDF' : 'Descargar Excel'}
        </a>
      ))}
    </div>
  );
}

/** Filtro adicional que se guarda en la URL (por ejemplo, usuario de la bitácora o tipo de documento). */
export function SelectParametro({ nombre, etiqueta, valor, opciones, todos, sinTodos }: { nombre: string; etiqueta: string; valor: string; opciones: { valor: string; etiqueta: string }[]; todos: string; sinTodos?: boolean }) {
  const router = useRouter();
  const ruta = usePathname();
  const params = useSearchParams();
  return (
    <label className="fld">
      {etiqueta}
      <select
        value={valor}
        onChange={(e) => {
          const p = new URLSearchParams(params.toString());
          if (e.target.value) p.set(nombre, e.target.value);
          else p.delete(nombre);
          router.push(`${ruta}?${p}`);
        }}
      >
        {!sinTodos && <option value="">{todos}</option>}
        {valor && !opciones.some((o) => o.valor === valor) && <option value={valor}>{valor}</option>}
        {opciones.map((o) => (
          <option key={o.valor} value={o.valor}>{o.etiqueta}</option>
        ))}
      </select>
    </label>
  );
}
