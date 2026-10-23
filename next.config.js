/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingIncludes: {
    '/api/business-overview/ceo-tracker': ['./assets/Brand_CEO_Tracker_v3.xlsx'],
  },
  ...(process.env.BUILD_CPUS ? { experimental: { cpus: Math.max(1, Number(process.env.BUILD_CPUS) || 1) } } : {}),
  compress: true,
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "firebasestorage.googleapis.com",
      },
    ],
  },
};

module.exports = nextConfig;
