import type { NextConfig } from "next";
import { resolve } from "node:path";

const profile = process.env.NEXT_PUBLIC_TUNAS_DEPLOYMENT;
const directory = profile === 'base-sepolia-alpha' ? 'base-sepolia-alpha' : profile === 'base-sepolia' ? 'base-sepolia' : '';
const deploymentRoute = '/api/deployment/\\[\\.\\.\\.path\\]';
const nextConfig: NextConfig = {
  outputFileTracingRoot: resolve(import.meta.dirname, '..'),
  outputFileTracingIncludes: {
    [deploymentRoute]: directory
      ? [`../deployments/${directory}/manifest.json`, `../deployments/${directory}/abi/*.json`]
      : ['../deployments/local.json', '../deployments/abi/*.json'],
  },
  outputFileTracingExcludes: {
    [deploymentRoute]: [
      '../deployments/.local.lock', '../deployments/base-sepolia/.deploy.lock', '../deployments/base-sepolia/.journal.json',
      '../deployments/base-sepolia-alpha/.deploy.lock', '../deployments/base-sepolia-alpha/.journal.json',
      '../deployments/demo-verification.json', '../deployments/measurements.json',
      ...(directory ? ['../deployments/local.json', '../deployments/abi/**'] : []),
      ...['base-sepolia', 'base-sepolia-alpha'].filter(profileDirectory => profileDirectory !== directory)
        .map(profileDirectory => `../deployments/${profileDirectory}/**`),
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
