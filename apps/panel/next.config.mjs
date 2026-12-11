/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // El panel vive dentro de un monorepo: incluir los archivos de la raíz al empaquetar.
  outputFileTracingRoot: new URL('../../', import.meta.url).pathname,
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
