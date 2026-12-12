import 'server-only';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { textoCelda, type Celda, type Columna, type Documento, type Seccion } from './exportar';

const AZUL = '0B0F4F';
const TINTA = '13242E';
const MUTED = '5A6A72';
const LINEA = 'DFE3DC';
const ZEBRA = 'F5F7F2';
const OFFSET_MS = -6 * 3_600_000;
/** Texto y fechas a la izquierda; cifras a la derecha. */
const IZQUIERDA = new Set<Columna['tipo']>(['texto', 'fecha', 'fechahora']);

function logo(): Buffer | null {
  try {
    return readFileSync(join(process.cwd(), 'public', 'logo.png'));
  } catch {
    return null;
  }
}

/* ------------------------------ Excel ------------------------------ */

const FORMATO: Partial<Record<Columna['tipo'], string>> = {
  entero: '#,##0',
  decimal: '#,##0.0',
  dinero: '"$"#,##0.00;[Red]-"$"#,##0.00',
  porcentaje: '0.0" %"',
  fecha: 'dd/mm/yyyy',
  fechahora: 'dd/mm/yyyy hh:mm',
};

/** Fechas como fecha real de Excel en hora de El Salvador. */
function valorExcel(v: Celda, tipo: Columna['tipo']): ExcelJS.CellValue {
  if (v === null || v === '') return null;
  if (typeof v === 'string') {
    if (tipo === 'fecha' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00Z`);
    if (tipo === 'fechahora' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(new Date(v).getTime() + OFFSET_MS);
  }
  return v;
}

function nombreHoja(nombre: string, usados: Set<string>): string {
  let n = nombre.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31);
  for (let i = 2; usados.has(n); i++) n = `${nombre.slice(0, 27)} (${i})`;
  usados.add(n);
  return n;
}

export async function aExcel(doc: Documento): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Republic Parking System';
  wb.created = new Date();
  const usados = new Set<string>();
  const img = logo();
  const idLogo = img ? wb.addImage({ buffer: img as unknown as ExcelJS.Buffer, extension: 'png' }) : null;

  for (const bloque of doc.bloques) {
    const ws = wb.addWorksheet(nombreHoja(bloque.parqueo, usados), { views: [{ showGridLines: false }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    const maxCols = Math.max(...bloque.secciones.map((s) => s.columnas.length), 2);
    if (idLogo !== null) ws.addImage(idLogo, { tl: { col: 0, row: 0 }, ext: { width: 77, height: 52 } });
    ws.getRow(1).height = 22;
    ws.getRow(2).height = 22;
    ws.getRow(3).height = 4;
    const cab = (fila: number, texto: string, fuente: Partial<ExcelJS.Font>) => {
      ws.mergeCells(fila, 2, fila, Math.max(maxCols, 2));
      const c = ws.getCell(fila, 2);
      c.value = texto;
      c.font = fuente;
      c.alignment = { vertical: 'middle' };
    };
    cab(1, `${doc.titulo} · ${bloque.parqueo}`, { bold: true, size: 15, color: { argb: `FF${AZUL}` } });
    cab(2, doc.filtros, { size: 10, color: { argb: `FF${MUTED}` } });
    cab(4, `Generado el ${doc.generado} · montos en US$ con IVA incluido`, { size: 9, italic: true, color: { argb: `FF${MUTED}` } });

    let fila = 6;
    const anchos = new Array<number>(maxCols).fill(10);
    for (const s of bloque.secciones) {
      fila = seccionExcel(ws, s, fila, anchos);
    }
    anchos.forEach((w, i) => (ws.getColumn(i + 1).width = Math.min(Math.max(w, 9), 48)));
  }
  if (!doc.bloques.length) wb.addWorksheet('Sin datos').getCell('A1').value = 'No hay datos para los filtros elegidos.';
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function seccionExcel(ws: ExcelJS.Worksheet, s: Seccion, inicio: number, anchos: number[]): number {
  let fila = inicio;
  const t = ws.getCell(fila, 1);
  t.value = s.titulo;
  t.font = { bold: true, size: 12, color: { argb: `FF${TINTA}` } };
  fila++;
  const cab = ws.getRow(fila);
  s.columnas.forEach((c, i) => {
    const celda = cab.getCell(i + 1);
    celda.value = c.titulo;
    celda.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${AZUL}` } };
    celda.alignment = { horizontal: IZQUIERDA.has(c.tipo) ? 'left' : 'right', vertical: 'middle', wrapText: true };
    anchos[i] = Math.max(anchos[i] ?? 10, c.titulo.length + 2);
  });
  cab.height = 20;
  fila++;
  if (!s.filas.length) {
    ws.getCell(fila, 1).value = 'Sin registros en el período.';
    ws.getCell(fila, 1).font = { italic: true, color: { argb: `FF${MUTED}` } };
    fila++;
  }
  const escribir = (valores: Celda[], esTotal: boolean, zebra: boolean) => {
    const r = ws.getRow(fila);
    s.columnas.forEach((c, i) => {
      const celda = r.getCell(i + 1);
      const v = valores[i] ?? null;
      celda.value = valorExcel(v, c.tipo);
      const fmt = FORMATO[c.tipo];
      if (fmt && typeof celda.value !== 'string') celda.numFmt = fmt;
      celda.alignment = { horizontal: IZQUIERDA.has(c.tipo) || typeof v === 'string' ? 'left' : 'right' };
      celda.border = { bottom: { style: 'thin', color: { argb: `FF${LINEA}` } } };
      if (esTotal) {
        celda.font = { bold: true };
        celda.border = { top: { style: 'thin', color: { argb: `FF${TINTA}` } }, bottom: { style: 'double', color: { argb: `FF${TINTA}` } } };
      } else if (zebra) {
        celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${ZEBRA}` } };
      }
      anchos[i] = Math.max(anchos[i] ?? 10, textoCelda(v, c.tipo).length + 2);
    });
    fila++;
  };
  s.filas.forEach((f, i) => escribir(f, false, i % 2 === 1));
  if (s.total && s.filas.length) escribir(s.total, true, false);
  if (s.nota) {
    ws.getCell(fila, 1).value = s.nota;
    ws.getCell(fila, 1).font = { italic: true, size: 9, color: { argb: `FF${MUTED}` } };
    fila++;
  }
  return fila + 1;
}

/* ------------------------------- PDF ------------------------------- */

const MARGEN = 36;

export function aPdf(doc: Documento): Promise<Buffer> {
  const ancho = Math.max(0, ...doc.bloques.flatMap((b) => b.secciones.map((s) => s.columnas.length)));
  const pdf = new PDFDocument({ size: 'LETTER', layout: ancho > 6 ? 'landscape' : 'portrait', margin: MARGEN, bufferPages: true, info: { Title: doc.titulo, Author: 'Republic Parking System' } });
  const partes: Buffer[] = [];
  pdf.on('data', (b: Buffer) => partes.push(b));
  const listo = new Promise<Buffer>((ok) => pdf.on('end', () => ok(Buffer.concat(partes))));
  const img = logo();
  const W = pdf.page.width - MARGEN * 2;
  const limite = () => pdf.page.height - MARGEN - 24;

  const encabezado = (parqueo: string) => {
    pdf.rect(0, 0, pdf.page.width, 74).fill(`#${AZUL}`);
    if (img) pdf.image(img, MARGEN, 12, { height: 50 });
    const x = MARGEN + (img ? 90 : 0);
    pdf.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(16).text(`${doc.titulo}`, x, 16, { width: W - (x - MARGEN), lineBreak: false, ellipsis: true });
    pdf.font('Helvetica').fontSize(10).fillColor('#C9D6DB').text(parqueo, x, 38, { width: W - (x - MARGEN) });
    pdf.fillColor(`#${MUTED}`).fontSize(8.5).text(doc.filtros, MARGEN, 84, { width: W });
    pdf.y = 104;
  };

  const blks = doc.bloques.length ? doc.bloques : [{ parqueo: '', secciones: [] }];
  blks.forEach((b, bi) => {
    if (bi > 0) pdf.addPage();
    encabezado(b.parqueo);
    if (!b.secciones.length) pdf.fillColor(`#${TINTA}`).fontSize(11).text('No hay datos para los filtros elegidos.', MARGEN, pdf.y);
    for (const s of b.secciones) tablaPdf(pdf, s, W, limite, () => encabezado(b.parqueo));
  });

  const rango = pdf.bufferedPageRange();
  for (let i = 0; i < rango.count; i++) {
    pdf.switchToPage(rango.start + i);
    const y = pdf.page.height - MARGEN + 6;
    pdf.font('Helvetica').fontSize(7.5).fillColor(`#${MUTED}`);
    pdf.text(`Republic Parking System de Centro América · Generado el ${doc.generado} · montos en US$ con IVA incluido`, MARGEN, y, { width: W - 80, lineBreak: false });
    pdf.text(`Página ${i + 1} de ${rango.count}`, MARGEN + W - 80, y, { width: 80, align: 'right', lineBreak: false });
  }
  pdf.end();
  return listo;
}

function tablaPdf(pdf: PDFKit.PDFDocument, s: Seccion, W: number, limite: () => number, nuevaPagina: () => void) {
  const pesos = s.columnas.map((c) => c.ancho ?? 1);
  const totalPeso = pesos.reduce((a, b) => a + b, 0);
  const anchos = pesos.map((p) => (p / totalPeso) * W);
  const ALTO = 15;
  const PAD = 4;
  const fs = s.columnas.length > 8 ? 7.5 : 8.5;

  const salto = (alto: number) => {
    if (pdf.y + alto > limite()) {
      pdf.addPage();
      nuevaPagina();
      return true;
    }
    return false;
  };

  /** Alto de una fila: las celdas de texto largo pasan a varias líneas en lugar de encimarse. */
  const altoDe = (valores: Celda[], estilo: 'cab' | 'normal' | 'zebra' | 'total') => {
    if (estilo === 'cab') return ALTO + 2;
    let alto = ALTO;
    s.columnas.forEach((c, i) => {
      const texto = textoCelda(valores[i] ?? null, c.tipo);
      if (!texto) return;
      const h = pdf.font(estilo === 'total' ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs).heightOfString(texto, { width: anchos[i]! - PAD * 2 });
      alto = Math.max(alto, Math.ceil(h) + 6);
    });
    return alto;
  };

  const fila = (valores: Celda[], estilo: 'cab' | 'normal' | 'zebra' | 'total', alto = altoDe(valores, estilo)) => {
    const y = pdf.y;
    if (estilo === 'cab') pdf.rect(MARGEN, y, W, ALTO + 2).fill(`#${AZUL}`);
    if (estilo === 'zebra') pdf.rect(MARGEN, y, W, alto).fill(`#${ZEBRA}`);
    let x = MARGEN;
    s.columnas.forEach((c, i) => {
      const v = valores[i] ?? null;
      const texto = estilo === 'cab' ? c.titulo : textoCelda(v, c.tipo);
      const derecha = !IZQUIERDA.has(c.tipo) && !(typeof v === 'string' && estilo !== 'cab');
      pdf
        .font(estilo === 'cab' || estilo === 'total' ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(fs)
        .fillColor(estilo === 'cab' ? '#FFFFFF' : `#${TINTA}`)
        .text(texto, x + PAD, y + 4, estilo === 'cab' ? { width: anchos[i]! - PAD * 2, align: derecha ? 'right' : 'left', lineBreak: false, ellipsis: true } : { width: anchos[i]! - PAD * 2, align: derecha ? 'right' : 'left', height: alto - 4 });
      x += anchos[i]!;
    });
    if (estilo === 'total') {
      pdf.moveTo(MARGEN, y).lineTo(MARGEN + W, y).lineWidth(0.8).strokeColor(`#${TINTA}`).stroke();
    } else if (estilo !== 'cab') {
      pdf.moveTo(MARGEN, y + alto).lineTo(MARGEN + W, y + alto).lineWidth(0.4).strokeColor(`#${LINEA}`).stroke();
    }
    pdf.y = y + alto;
  };

  salto(ALTO * 4 + 20);
  pdf.font('Helvetica-Bold').fontSize(11).fillColor(`#${TINTA}`).text(s.titulo, MARGEN, pdf.y + 6, { width: W });
  pdf.y += 4;
  fila([], 'cab');
  if (!s.filas.length) {
    pdf.font('Helvetica-Oblique').fontSize(9).fillColor(`#${MUTED}`).text('Sin registros en el período.', MARGEN + PAD, pdf.y + 4);
    pdf.y += 6;
  }
  s.filas.forEach((f, i) => {
    const estilo = i % 2 ? 'zebra' : 'normal';
    const alto = altoDe(f, estilo);
    if (salto(alto)) fila([], 'cab');
    fila(f, estilo, alto);
  });
  if (s.total && s.filas.length) {
    if (salto(ALTO)) fila([], 'cab');
    fila(s.total, 'total');
  }
  if (s.nota) {
    salto(14);
    pdf.font('Helvetica-Oblique').fontSize(8).fillColor(`#${MUTED}`).text(s.nota, MARGEN, pdf.y + 4, { width: W });
  }
  pdf.y += 14;
}
