import type { NextConfig } from "next";
import { resolve } from "node:path";

const sepolia = process.env.NEXT_PUBLIC_TUNAS_DEPLOYMENT === 'base-sepolia';
const deploymentRoute = '/api/deployment/\\[\\.\\.\\.path\\]';
const nextConfig: NextConfig = {
  outputFileTracingRoot: resolve(import.meta.dirname, '..'),
  outputFileTracingIncludes: {
    [deploymentRoute]: sepolia
      ? ['../deployments/base-sepolia/manifest.json', '../deployments/base-sepolia/abi/*.json']
      : ['../deployments/local.json', '../deployments/abi/*.json'],
  },
  outputFileTracingExcludes: {
    [deploymentRoute]: [
      '../deployments/.local.lock', '../deployments/base-sepolia/.deploy.lock', '../deployments/base-sepolia/.journal.json',
      '../deployments/demo-verification.json', '../deployments/measurements.json',
      ...(sepolia ? ['../deployments/local.json', '../deployments/abi/**'] : ['../deployments/base-sepolia/**']),
    ],
  },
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
