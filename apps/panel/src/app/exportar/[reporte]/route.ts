import { cookies } from 'next/headers';
import { type NextRequest } from 'next/server';
import { aExcel, aPdf } from '@/lib/archivos';
import { ErrorCentral } from '@/lib/central';
import { armarDocumento, nombreArchivo, REPORTES, type IdReporte } from '@/lib/exportar';
import { leerFiltro } from '@/lib/periodo';
import { COOKIE_SESION, verificarToken } from '@/lib/sesion';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const TIPOS = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

/** Descarga un reporte del panel en PDF o Excel con los mismos filtros de la pantalla. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ reporte: string }> }) {
  if (!verificarToken((await cookies()).get(COOKIE_SESION)?.value, process.env.SESION_SECRETO)) {
    return new Response('Sesión vencida. Vuelva a iniciar sesión.', { status: 401 });
  }
  const { reporte } = await params;
  if (!(reporte in REPORTES)) return new Response('Reporte desconocido', { status: 404 });
  const q = req.nextUrl.searchParams;
  const formato = q.get('formato') === 'xlsx' ? 'xlsx' : 'pdf';
  const f = leerFiltro({ periodo: q.get('periodo') ?? undefined, parqueo: q.get('parqueo') ?? undefined, cajero: q.get('cajero') ?? undefined });
  try {
    const doc = await armarDocumento(reporte as IdReporte, f);
    const archivo = formato === 'xlsx' ? await aExcel(doc) : await aPdf(doc);
    return new Response(new Uint8Array(archivo), {
      headers: {
        'content-type': TIPOS[formato],
        'content-disposition': `attachment; filename="${nombreArchivo(doc, f, formato)}"`,
        'cache-control': 'no-store',
      },
    });
  } catch (e) {
    const msg = e instanceof ErrorCentral ? e.message : 'No se pudo generar el archivo.';
    if (!(e instanceof ErrorCentral)) console.error(e);
    return new Response(msg, { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
}
