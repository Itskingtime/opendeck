import { readFileSync } from 'node:fs'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
const RED = readFileSync(new URL('./generated/red.png', import.meta.url)).toString('base64')
const server = new Server({ name: 'echo-test', version: '1.0.0' }, { capabilities: { tools: {} } })
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
  { name: 'echo', description: 'Echo a message back', inputSchema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] } },
  { name: 'red_square', description: 'Return a small square image', inputSchema: { type: 'object', properties: {} } } ] }))
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.name === 'echo') return { content: [{ type: 'text', text: 'echo: ' + req.params.arguments.message }] }
  if (req.params.name === 'red_square') return { content: [{ type: 'image', data: RED, mimeType: 'image/png' }] }
  return { content: [{ type: 'text', text: 'unknown tool' }], isError: true }
})
await server.connect(new StdioServerTransport())
