#!/usr/bin/env node
/**
 * Interactive setup wizard (`npm run setup`).
 * Helps non-technical merchants & developers configure .env, optionally push
 * Supabase migrations, and generate a cryptographically secure one-time
 * first-admin claim secret.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const ENV_PATH = path.join(ROOT, '.env');

function hasCommand(cmd) {
  const res = spawnSync(cmd, ['--version'], { stdio: 'ignore' });
  return res.status === 0;
}

function generateSetupSecret() {
  return crypto.randomBytes(24).toString('base64url');
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

async function main() {
  const rl = readline.createInterface({ input, output });
  try {
    console.log('\n==============================================================');
    console.log('  Serverless Product Admin — Guided Store Setup');
    console.log('==============================================================\n');
    console.log('Before starting, create a project at https://supabase.com/dashboard');
    console.log('and open Project Settings → API to copy your Project URL and anon key.\n');

    let existingUrl = '';
    let existingKey = '';
    if (fs.existsSync(ENV_PATH)) {
      const content = fs.readFileSync(ENV_PATH, 'utf8');
      existingUrl = (content.match(/^VITE_SUPABASE_URL=(.*)$/m)?.[1] || '').trim();
      existingKey = (content.match(/^VITE_SUPABASE_ANON_KEY=(.*)$/m)?.[1] || '').trim();
      console.log('Found existing .env file (press Enter to keep current values).\n');
    }

    const urlPrompt = existingUrl
      ? `Supabase Project URL [${existingUrl}]: `
      : 'Supabase Project URL (e.g. https://xxxx.supabase.co): ';
    const rawUrl = (await rl.question(urlPrompt)).trim() || existingUrl;

    const keyPrompt = existingKey
      ? 'Supabase anon public key [keep existing]: '
      : 'Supabase anon public key: ';
    const rawKey = (await rl.question(keyPrompt)).trim() || existingKey;

    if (!rawUrl || !rawUrl.startsWith('https://') || !rawKey) {
      console.error('\nError: A valid https:// Supabase URL and anon public key are required.');
      process.exitCode = 1;
      return;
    }

    const cleanUrl = rawUrl.replace(/\/+$/, '');
    fs.writeFileSync(
      ENV_PATH,
      `VITE_SUPABASE_URL=${cleanUrl}\nVITE_SUPABASE_ANON_KEY=${rawKey}\n`,
      'utf8'
    );
    console.log('\n✓ Wrote .env successfully.');

    // Extract project ref if standard *.supabase.co URL
    const refMatch = cleanUrl.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co$/i);
    const projectRef = refMatch?.[1] || null;

    if (hasCommand('supabase') && projectRef) {
      const pushAns = (await rl.question(
        `\nSupabase CLI detected. Link project "${projectRef}" and push migrations now? (y/N): `
      )).trim().toLowerCase();

      if (pushAns === 'y' || pushAns === 'yes') {
        console.log('\nLinking Supabase project…');
        const linkRes = spawnSync('supabase', ['link', '--project-ref', projectRef], { stdio: 'inherit' });
        if (linkRes.status === 0) {
          console.log('\nPushing canonical migrations…');
          spawnSync('supabase', ['db', 'push'], { stdio: 'inherit' });
        }
      }
    } else {
      console.log('\nNext: Push database migrations using Supabase CLI:');
      console.log(`  npx supabase link --project-ref ${projectRef || '<your-project-ref>'}`);
      console.log('  npx supabase db push');
    }

    console.log('\n--------------------------------------------------------------');
    console.log('  First-Run Admin Claim Secret (Single-Use, Valid 24 Hours)');
    console.log('--------------------------------------------------------------');
    console.log('\n1. Run this SQL once in your Supabase SQL Editor (only needed if no admin exists yet):\n');
    console.log('   SELECT private.generate_admin_claim_secret(24);\n');
    console.log('2. Copy the returned secret (DO NOT commit to Git).');
    console.log('3. Start the app (`npm run dev`) and visit: http://localhost:5173/admin/setup');
    console.log('4. Create/sign in to your owner account and paste the secret to claim admin.\n');
    console.log('--------------------------------------------------------------');
    console.log('Note: Supabase Free Tier projects auto-pause after ~7 days of inactivity.');
    console.log('For live daily commerce, Supabase Pro is strongly recommended.');
    console.log('--------------------------------------------------------------\n');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
