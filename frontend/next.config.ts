import type { NextConfig } from 'next';

const config: NextConfig = {
  // ngrok gives this dev tunnel a public hostname outside localhost.
  allowedDevOrigins: ['*.ngrok-free.app', '*.ngrok-free.dev'],
  async rewrites() {
    return [{ source: '/realtime/:path*', destination: `${process.env.API_URL ?? 'http://127.0.0.1:3001'}/realtime/:path*` }, { source: '/api/:path*', destination: `${process.env.API_URL ?? 'http://127.0.0.1:3001'}/:path*` }];
  },
};

export default config;
