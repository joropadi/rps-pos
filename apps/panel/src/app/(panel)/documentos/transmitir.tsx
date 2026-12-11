'use client';

import { useState, useTransition } from 'react';
import { transmitirDocumentos, type Resultado } from '../acciones-admin';

export function BotonTransmitir() {
  const [r, setR] = useState<Resultado<unknown> | null>(null);
  const [pend, iniciar] = useTransition();
  return (
    <>
      <button className="btn dk" disabled={pend} onClick={() => iniciar(async () => setR(await transmitirDocumentos()))}>
        {pend ? 'Transmitiendo…' : 'Transmitir a Hacienda'}
      </button>
      {r && <span style={{ fontSize: 14 }}>{r.ok ? r.mensaje : r.error}</span>}
    </>
  );
}
