/* eslint-disable @typescript-eslint/no-require-imports */
const { createClient } = require('@libsql/client');
const path = require('path');
const bcrypt = require('bcryptjs');

const client = createClient({ url: 'file:' + path.join(process.cwd(), 'local.db') });

async function purge() {
  console.log('Purging fake data from local.db...');

  // 1. Clear all child tables
  await client.execute('DELETE FROM views');
  await client.execute('DELETE FROM likes');
  await client.execute('DELETE FROM saved_albums');
  await client.execute('DELETE FROM comments');
  await client.execute('DELETE FROM chat_messages');
  await client.execute('DELETE FROM dmca_messages');
  await client.execute('DELETE FROM dmca_tickets');
  await client.execute('DELETE FROM moderation_logs');
  await client.execute('DELETE FROM media_assets');
  await client.execute('DELETE FROM posts');
  await client.execute('DELETE FROM albums');

  // 2. Delete all users EXCEPT admin, moderator, creator, anonymous
  await client.execute(
    "DELETE FROM users WHERE username NOT IN ('admin', 'moderator', 'creator', 'anonymous')"
  );

  // 3. Ensure the 3 core accounts exist with clean passwords and roles
  const adminPass = await bcrypt.hash('Admin1234!', 10);
  const modPass = await bcrypt.hash('Mod1234!', 10);
  const userPass = await bcrypt.hash('User1234!', 10);
  const anonPass = await bcrypt.hash('AnonPass1234!', 10);
  const now = Date.now();

  const ensureUser = async (id, username, email, hash, role, isMod) => {
    const existing = await client.execute({
      sql: 'SELECT id FROM users WHERE username = ?',
      args: [username],
    });
    if (existing.rows.length === 0) {
      await client.execute({
        sql: 'INSERT INTO users (id, username, email, password_hash, role, status, is_mod_highlighted, display_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        args: [id, username, email, hash, role, 'active', isMod, username, now],
      });
    } else {
      await client.execute({
        sql: 'UPDATE users SET email = ?, password_hash = ?, role = ?, status = ?, is_mod_highlighted = ? WHERE username = ?',
        args: [email, hash, role, 'active', isMod, username],
      });
    }
  };

  await ensureUser('admin-id-001', 'admin', 'admin@newleakz.local', adminPass, 'admin', 1);
  await ensureUser('mod-id-002', 'moderator', 'mod@newleakz.local', modPass, 'moderator', 1);
  await ensureUser('creator-id-003', 'creator', 'creator@newleakz.local', userPass, 'user', 0);
  await ensureUser('anon-id-000', 'anonymous', 'anonymous@newleakz.local', anonPass, 'anonymous', 0);

  const finalUsers = await client.execute('SELECT username, role, status, is_mod_highlighted FROM users');
  console.log('Clean Users Remaining:', finalUsers.rows);

  const finalAlbums = await client.execute('SELECT count(*) as count FROM albums');
  console.log('Clean Albums Count:', finalAlbums.rows[0].count);

  const finalLogs = await client.execute('SELECT count(*) as count FROM moderation_logs');
  console.log('Clean Mod Logs Count:', finalLogs.rows[0].count);

  const finalTickets = await client.execute('SELECT count(*) as count FROM dmca_tickets');
  console.log('Clean DMCA Tickets Count:', finalTickets.rows[0].count);
}

purge().catch(console.error);
