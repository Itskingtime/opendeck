import Ajv, { type ValidateFunction } from 'ajv'
import { TOOL_SCHEMAS } from './schemas'

const ajv = new Ajv({ allErrors: false, strict: false, coerceTypes: false })
// Built-in schemas are compiled once at start-up; MCP schemas are added when a server connects.
const validators = new Map<string, ValidateFunction>()
for (const tool of TOOL_SCHEMAS) validators.set(tool.name, ajv.compile(tool.parameters))

/** Adds (or replaces) the schema of a tool. A schema that does not compile means that tool is not validated. */
export function addToolSchema(name: string, schema: object): void {
  try {
    validators.set(name, ajv.compile(schema))
  } catch {
    validators.delete(name)
  }
}

export function removeToolSchema(name: string): void {
  validators.delete(name)
}

/** One line describing what is wrong with the arguments, or null when they are fine. */
export function validateArgs(name: string, args: unknown): string | null {
  const v = validators.get(name)
  if (!v) return null
  return v(args) ? null : ajv.errorsText(v.errors, { dataVar: 'args' })
}
