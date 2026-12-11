import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { crearToken, verificarCredenciales, verificarToken, DURACION_SESION_S } from '@/lib/sesion';
import { rangoDesdeParametros, sumarDias } from '@/lib/fechas';

const SECRETO = 'x'.repeat(40);

describe('sesión', () => {
  it('acepta un token válido y rechaza alterados, vencidos o con otro secreto', () => {
    const t = crearToken('admin', SECRETO, 1000);
    expect(verificarToken(t, SECRETO, 1001)?.usuario).toBe('admin');
    expect(verificarToken(t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A'), SECRETO, 1001)).toBeNull();
    expect(verificarToken(t, SECRETO, 1000 + DURACION_SESION_S + 1)).toBeNull();
    expect(verificarToken(t, 'y'.repeat(40), 1001)).toBeNull();
    expect(verificarToken(undefined, SECRETO)).toBeNull();
  });

  it('exige un secreto largo', () => {
    expect(() => crearToken('admin', 'corto')).toThrow(/32 caracteres/);
  });

  it('verifica claves con el hash generado por el script', () => {
    const entrada = execFileSync('node', ['scripts/hash-clave.mjs', 'Clave-Segura-1'], { encoding: 'utf8' }).trim();
    const config = `gerencia:${entrada};otro:aa:bb`;
    expect(verificarCredenciales('gerencia', 'Clave-Segura-1', config)).toBe(true);
    expect(verificarCredenciales('gerencia', 'otra', config)).toBe(false);
    expect(verificarCredenciales('nadie', 'Clave-Segura-1', config)).toBe(false);
    expect(verificarCredenciales('gerencia', 'Clave-Segura-1', undefined)).toBe(false);
  });
});

describe('rango de fechas', () => {
  const ahora = new Date('2026-12-10T03:00:00Z'); // 9 dic 21:00 en El Salvador

  it('usa los últimos 30 días en hora local por defecto', () => {
    expect(rangoDesdeParametros({}, ahora)).toEqual({ desde: '2026-11-10', hasta: '2026-12-09' });
  });

  it('respeta un rango válido e ignora uno invertido', () => {
    expect(rangoDesdeParametros({ desde: '2026-12-01', hasta: '2026-12-05' }, ahora)).toEqual({ desde: '2026-12-01', hasta: '2026-12-05' });
    expect(rangoDesdeParametros({ desde: '2026-12-09', hasta: '2026-12-01' }, ahora).desde).toBe(sumarDias('2026-12-01', -29));
  });
});

describe('sesión con rol', () => {
  it('guarda nombre y rol, y rechaza roles que no entran al panel', () => {
    const t = crearToken({ usuario: 'lherrera', nombre: 'Lucía Herrera', rol: 'Facturación oficina', parqueoId: null }, SECRETO, 1000);
    expect(verificarToken(t, SECRETO, 1001)).toMatchObject({ usuario: 'lherrera', nombre: 'Lucía Herrera', rol: 'Facturación oficina' });
    const cajero = crearToken({ usuario: 'alopez', nombre: 'Ana', rol: 'Cajero' as never, parqueoId: 'octava' }, SECRETO, 1000);
    expect(verificarToken(cajero, SECRETO, 1001)).toBeNull();
  });
});

describe('supervisor y cambio de contraseña', () => {
  it('acepta el rol Supervisor y conserva la marca de cambio de contraseña', () => {
    const t = crearToken({ usuario: 'sgomez', nombre: 'Sandra Gómez', rol: 'Supervisor', parqueoId: null, debeCambiar: true }, SECRETO, 1000);
    expect(verificarToken(t, SECRETO, 1001)).toMatchObject({ rol: 'Supervisor', debeCambiar: true });
  });
});
