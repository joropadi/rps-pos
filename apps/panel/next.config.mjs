import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // El panel vive dentro de un monorepo: incluir los archivos de la raíz al empaquetar.
  // fileURLToPath da una ruta válida también en Windows (D:\...), donde .pathname devuelve /D:/...
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  // pdfkit lee sus fuentes (.afm) del disco: no se empaqueta y sus datos se copian a la salida.
  serverExternalPackages: ['pdfkit', 'exceljs'],
  // Node 22 resuelve "module-sync" en estos paquetes y el rastreo de Next no lo sigue: se incluyen completos.
  outputFileTracingIncludes: {
    '/exportar/[reporte]': [
      '../../node_modules/pdfkit/js/**',
      '../../node_modules/generator-function/**',
      '../../node_modules/async-function/**',
      '../../node_modules/file-type/**',
    ],
  },
};

export default nextConfig;
