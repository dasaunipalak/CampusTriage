const path = require('node:path');
function deploymentConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  let appOrigin = null;
  if (env.APP_ORIGIN?.trim()) {
    const url = new URL(env.APP_ORIGIN.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('APP_ORIGIN must be an origin without credentials, path, query or fragment.');
    appOrigin = url.origin;
  }
  const proxyHops = Number(env.TRUST_PROXY || 0);
  if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 5) throw new Error('TRUST_PROXY must be a trusted proxy hop count from 0 to 5.');
  if (production) {
    if (!appOrigin?.startsWith('https://')) throw new Error('Production requires an HTTPS APP_ORIGIN.');
    if (!env.DB_PATH || !path.isAbsolute(env.DB_PATH)) throw new Error('Production requires an absolute DB_PATH on persistent storage.');
    if (!env.ADMIN_USERNAME || !/^[a-f0-9]+:[a-f0-9]{128}$/i.test(env.ADMIN_PASSWORD_HASH || '')) throw new Error('Production requires configured admin credentials with a scrypt password hash.');
  }
  return { production, appOrigin, proxyHops, host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1') };
}
module.exports = { deploymentConfig };
