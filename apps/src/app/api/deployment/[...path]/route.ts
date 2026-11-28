import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { configuredEnvironment, deploymentAbiFile, deploymentProfiles } from '@/lib/tunas/domain'

export const dynamic = 'force-dynamic'
export async function GET(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params
  const file = path.join('/')
  const profile = deploymentProfiles[configuredEnvironment(process.env.NEXT_PUBLIC_TUNAS_DEPLOYMENT)]
  if (!file.startsWith(profile.directory) ||
      (file !== profile.directory + profile.manifest && !deploymentAbiFile.test(file.slice(profile.directory.length))))
    return Response.json({ error: 'File tidak tersedia.' }, { status: 404 })
  try {
    const bytes = await readFile(resolve(process.cwd(), '../deployments', file))
    return new Response(bytes, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  } catch {
    return Response.json({ error: 'Deployment ' + profile.walletLabel + ' belum tersedia.' }, { status: 503 })
  }
}
