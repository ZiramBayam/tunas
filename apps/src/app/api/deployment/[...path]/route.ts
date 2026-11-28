import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export const dynamic = 'force-dynamic'
export async function GET(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params
  const file = path.join('/')
  if (file !== 'local.json' && !/^abi\/[A-Za-z][A-Za-z0-9]*\.[a-f0-9]{64}\.json$/.test(file))
    return Response.json({ error: 'File tidak tersedia.' }, { status: 404 })
  try {
    const bytes = await readFile(resolve(process.cwd(), '../deployments', file))
    return new Response(bytes, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  } catch {
    return Response.json({ error: 'Deployment lokal belum tersedia.' }, { status: 503 })
  }
}
