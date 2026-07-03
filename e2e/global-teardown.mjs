export default async function globalTeardown() {
  const { stub, fixtures } = globalThis.__llmtServers ?? {}
  stub?.close()
  fixtures?.close()
}
