'use strict';
// Compatibility columns required by actual notification side effects in disposable integration DBs.
async function ensureNotificationFixtureSchema(connection, database) {
    // Disposable-only notification fields used by the real report side effects.
    for (const [column, ddl] of [
      ['link_url', 'TEXT NULL'], ['entity_type', 'VARCHAR(50) NULL'], ['entity_id', 'VARCHAR(120) NULL']
    ]) {
      const [[present]] = await connection.query(
        'SELECT 1 AS present FROM information_schema.columns WHERE table_schema=? AND table_name=\'notifications\' AND column_name=? LIMIT 1',
        [database, column]
      );
      if (!present) await connection.query(`ALTER TABLE notifications ADD COLUMN \`${column}\` ${ddl}`);
    }
}
module.exports={ensureNotificationFixtureSchema};
