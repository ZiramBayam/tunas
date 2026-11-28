import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      { source: '/dashboard/:path*', destination: '/app', permanent: false },
      { source: '/claims/:path*', destination: '/app/claims', permanent: false },
      { source: '/reserve/:path*', destination: '/app/reserve', permanent: false },
      ...['accounts', 'transactions', 'transfers', 'cards', 'crypto', 'analytics',
      'investments', 'budgets', 'settings', 'notifications', 'support', 'sign-in', 'sign-up']
      .map(path => ({ source: '/' + path + '/:path*', destination: '/app', permanent: false }))
    ]
  },
};

export default nextConfig;
