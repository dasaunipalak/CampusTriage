// Read a password from stdin so it does not enter shell history or process arguments.
const { hashPassword } = require('../src/auth/routes');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const password = input.replace(/\r?\n$/, '');
  if (password.length < 12 || password.length > 1024) { console.error('Use a password of 12–1024 characters.'); process.exitCode = 1; return; }
  console.log(hashPassword(password));
});
