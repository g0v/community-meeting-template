import { readFile } from 'node:fs/promises'

export async function applyMigration(db, name) {
  const sql = await readFile(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8')
  // Keep the final statement of a trigger together with its END.
  for (const statement of sql.trim().split(/;\r?\n(?!END;)/).filter(Boolean)) {
    await db.prepare(statement).run()
  }
}
