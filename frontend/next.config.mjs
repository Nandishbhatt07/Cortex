/** @type {import("next").NextConfig} */
const config = {
  outputFileTracingRoot: import.meta.dirname,
  output: "export",
  devIndicators: false,
  poweredByHeader: false,
  experimental: { cpus: 2 },
};
export default config;
