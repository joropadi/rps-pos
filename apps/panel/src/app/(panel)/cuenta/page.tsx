import { exigir } from '@/lib/acceso';
import { FormularioClave } from './formulario';

export default async function Cuenta() {
  const s = await exigir('cuenta');
  return (
    <>
      <h1>Mi contraseña</h1>
      <p className="sub">{s.nombre} · {s.rol} · usuario {s.usuario}</p>
      <FormularioClave obligatorio={Boolean(s.debeCambiar)} />
    </>
  );
}
