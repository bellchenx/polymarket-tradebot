#!/usr/bin/env tsx
/**
 * Derive L2 API credentials from a wallet private key
 *
 * Usage:
 *   POLY_PRIVATE_KEY=0x... pnpm tsx scripts/derive-credentials.ts
 *
 * This will output the credentials to add to your .env file.
 */

import { config as dotenvConfig } from 'dotenv';
dotenvConfig();

import { createOrDeriveApiKey, getAddressFromPrivateKey } from '../src/clients/key-derivation.js';

const privateKey = process.env.POLY_PRIVATE_KEY;

if (!privateKey) {
  console.error('Error: Set POLY_PRIVATE_KEY environment variable');
  console.error('');
  console.error('Usage:');
  console.error('  POLY_PRIVATE_KEY=0x... pnpm tsx scripts/derive-credentials.ts');
  process.exit(1);
}

async function main() {
  console.log('Deriving Polymarket L2 API credentials...\n');

  const address = getAddressFromPrivateKey(privateKey);
  console.log('Wallet Address:', address);

  try {
    const credentials = await createOrDeriveApiKey(privateKey);

    console.log('\n=== Add these to your .env file ===\n');
    console.log(`POLY_ADDRESS=${address}`);
    console.log(`POLY_API_KEY=${credentials.apiKey}`);
    console.log(`POLY_SECRET=${credentials.secret}`);
    console.log(`POLY_PASSPHRASE=${credentials.passphrase}`);
    console.log('\n=== Done ===\n');
    console.log('IMPORTANT: Never commit your .env file or share these credentials!');
  } catch (error) {
    console.error('\nFailed to derive credentials:', error);
    console.error('\nPossible causes:');
    console.error('1. Invalid private key format (should start with 0x)');
    console.error('2. Network issues connecting to Polymarket API');
    console.error('3. Wallet not registered with Polymarket');
    process.exit(1);
  }
}

main();
