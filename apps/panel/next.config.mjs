/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // El panel vive dentro de un monorepo: incluir los archivos de la raíz al empaquetar.
  outputFileTracingRoot: new URL('../../', import.meta.url).pathname,
};

export default nextConfig;
