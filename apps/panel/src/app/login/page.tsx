import { FormularioLogin } from './formulario';

export default function Login() {
  return (
    <div id="login">
      <div className="lg-art">
        <img src="/logo.png" alt="Republic Parking System de Centro América" width={124} height={84} />
        <div>
          <h2>Sistema de parqueo y facturación electrónica</h2>
          <p>Reportes de ventas, cierres de caja y facturación DTE de La Octava y Cruz Roja.</p>
        </div>
        <svg className="bars" viewBox="0 0 200 140" aria-hidden="true">
          <g fill="none" stroke="#fff" strokeWidth="3">
            <rect x="10" y="20" width="56" height="110" rx="6" />
            <rect x="76" y="20" width="56" height="110" rx="6" />
            <rect x="142" y="20" width="56" height="110" rx="6" />
            <path d="M30 95V55h10a10 10 0 0 1 0 20H30" />
          </g>
        </svg>
      </div>
      <div className="lg-form">
        <FormularioLogin />
      </div>
    </div>
  );
}
