'use strict';

/**
 * One file from an SFTP server that asks for a password, fetched with the system's own OpenSSH client (8.4 or newer, on
 * GitHub's runners and macOS alike). The server must show the key given here. The password goes to the client through
 * its environment, never on a command line, in a file or in an error.
 */

const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { describeFile } = require('./download');

const ASKPASS = '#!/bin/sh\nprintf \'%s\\n\' "$PANTOPUS_SFTP_PASSWORD"\n';

function run(args, env, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn('sftp', args, { env, stdio: ['ignore', 'ignore', 'pipe'], timeout: timeoutMs });
    let said = '';
    child.stderr.on('data', (chunk) => { said = (said + chunk).slice(-2000); });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, said }));
  });
}

/**
 * Fetches `remote` from sftp://user@host to `dest`. `hostKeys` are the server's public keys ("ssh-ed25519 AAAA…").
 * Answers { bytes, sha256, expected_bytes } as download.js does.
 */
async function sftpToFile({ host, port = 22, hostKeys, user, password, remote, dest, label = 'file', timeoutMs = 60 * 60 * 1000 }) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pantopus-sftp-'));
  try {
    const askpass = path.join(dir, 'askpass');
    const known = path.join(dir, 'known_hosts');
    await fsp.writeFile(askpass, ASKPASS, { mode: 0o700 });
    await fsp.writeFile(known, hostKeys.map((key) => `${port === 22 ? host : `[${host}]:${port}`} ${key}\n`).join(''), { mode: 0o600 });
    const options = {
      UserKnownHostsFile: known,
      GlobalKnownHostsFile: '/dev/null',
      StrictHostKeyChecking: 'yes',
      PubkeyAuthentication: 'no',
      PreferredAuthentications: 'password,keyboard-interactive',
      NumberOfPasswordPrompts: '1',
      ConnectTimeout: '30',
      ServerAliveInterval: '30',
    };
    const { code, signal, said } = await run(
      ['-F', '/dev/null', '-P', String(port), ...Object.entries(options).flatMap(([name, value]) => ['-o', `${name}=${value}`]),
        `${user}@${host}:${remote}`, dest],
      { PATH: process.env.PATH, HOME: dir, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force', PANTOPUS_SFTP_PASSWORD: password },
      timeoutMs,
    );
    if (code !== 0) {
      // The client's last words are always "Connection closed" or "Disconnected"; the reason is before them.
      const lines = said.split('\n').map((line) => line.trim()).filter(Boolean);
      const why = lines.filter((line) => !/^(Connection closed|Disconnected)/.test(line)).pop() || lines.pop() || (signal ? `stopped (${signal})` : `exit ${code}`);
      throw new Error(`${label}: ${why.split(password).join('***').slice(0, 200)}`);
    }
    return await describeFile(dest);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

module.exports = { sftpToFile };
