const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const image = `example/backend@sha256:${'a'.repeat(64)}`;
// Each host script runs as `bash -c '<registry session>' pantopus-deploy <arguments>`; these are the arguments.
const hostArgs = (call) => call.at(-1).replace(/^bash -c '[^']*' pantopus-deploy /, '');

function invoke(binding) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantopus-remote-test-'));
  try {
    const log = path.join(dir, 'ssh.jsonl');
    fs.writeFileSync(path.join(dir, 'ssh'), `#!/usr/bin/env node
const fs = require('node:fs');
fs.readFileSync(0);
fs.appendFileSync(process.env.SSH_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');
`, { mode: 0o755 });
    const result = spawnSync('bash', ['scripts/deploy/remote.sh'], {
      cwd: root, encoding: 'utf8', env: {
        ...process.env, PATH: `${dir}:${process.env.PATH}`, SSH_LOG: log,
        EC2_HOST: 'host.example.invalid', EC2_USERNAME: 'ec2-user',
        EC2_SSH_KEY: 'synthetic-key', EC2_KNOWN_HOSTS: 'synthetic-host-key',
        DOCKERHUB_USERNAME: 'example', DOCKERHUB_TOKEN: 'synthetic-token',
        DEPLOY_IMAGE: image, DEPLOY_TARGET: 'staging', DEPLOY_API_BIND: binding,
      },
    });
    const calls = fs.existsSync(log)
      ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [];
    return { ...result, calls };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Exercise the binding actually supplied by each workflow's remote-script step.
// Keeping this connected to the workflow catches a missing env entry, which
// direct remote.sh tests cannot: the script intentionally defaults to 8000.
function workflowBinding(workflowName, variables) {
  const lines = fs.readFileSync(path.join(root, '.github/workflows', workflowName), 'utf8').split('\n');
  const start = lines.findIndex(line => line === '      - name: Deploy API and worker');
  assert.notEqual(start, -1, `${workflowName} must have the remote deployment step`);
  const next = lines.findIndex((line, index) => index > start && /^      - /.test(line));
  const step = lines.slice(start, next < 0 ? lines.length : next);
  assert.ok(step.includes('        run: bash scripts/deploy/remote.sh'));
  const setting = step.find(line => /^          DEPLOY_API_BIND:/.test(line));
  if (!setting) return '';
  assert.equal(setting.trim(), 'DEPLOY_API_BIND: ${{ vars.BACKEND_API_BIND }}');
  return variables.BACKEND_API_BIND || '';
}

for (const workflow of ['deploy-backend.yml', 'rollback-backend.yml']) {
  test(`${workflow} keeps the configured staging binding through the remote command`, () => {
    const result = invoke(workflowBinding(workflow, { BACKEND_API_BIND: '127.0.0.1:18001' }));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(hostArgs(result.calls[0]), `staging ${image} 127.0.0.1:18001`);
  });

  test(`${workflow} preserves the default binding when no environment override is configured`, () => {
    const result = invoke(workflowBinding(workflow, {}));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(hostArgs(result.calls[0]), `staging ${image} 8000`);
  });

  test(`${workflow} rejects an invalid configured binding before SSH`, () => {
    const result = invoke(workflowBinding(workflow, { BACKEND_API_BIND: '18001; false' }));
    assert.equal(result.status, 2);
    assert.deepEqual(result.calls, []);
  });
}

test('remote rollout forwards the validated staging bind and pins the host key', () => {
  const result = invoke('127.0.0.1:18001');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.calls.length, 2);
  assert.equal(hostArgs(result.calls[0]), `staging ${image} 127.0.0.1:18001`);
  assert.equal(hostArgs(result.calls[1]), 'staging');
  for (const args of result.calls) assert.ok(args.includes('StrictHostKeyChecking=yes'));
});

test('remote rollout retains the default port when the environment variable is unset', () => {
  const result = invoke('');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(hostArgs(result.calls[0]), `staging ${image} 8000`);
});

for (const binding of ['65536', '127.0.0.1:0', '18001; false', '$(false)', 'localhost:18001']) {
  test(`remote rollout rejects unsafe binding before SSH: ${binding}`, () => {
    const result = invoke(binding);
    assert.equal(result.status, 2);
    assert.deepEqual(result.calls, []);
  });
}
