#!/usr/bin/env tsx
/**
 * Turnkey Setup Script
 *
 * Single unified setup script that handles all scenarios:
 *
 * 1. FIRST TIME (no bootstrap key):
 *    - Generates API key pair
 *    - Waits for you to add public key to Turnkey dashboard
 *    - Creates wallet and Ethereum address
 *    - Saves credentials as bootstrap for future deployments
 *
 * 2. NEW MACHINE (has bootstrap key):
 *    - Fully automated, no interaction required
 *    - Generates unique machine-specific key
 *    - Registers via bootstrap key
 *    - Configures everything automatically
 *
 * 3. CLEANUP (--clean flag):
 *    - Lists all local keys
 *    - Removes key files from ~/.config/turnkey/keys/
 *    - Clears Turnkey variables from .env
 *
 * Usage:
 *   pnpm setup:turnkey           # Setup
 *   pnpm setup:turnkey --silent  # Automated setup (no output)
 *   pnpm setup:turnkey --clean   # Remove all local keys
 *
 * Environment:
 *   TURNKEY_ORGANIZATION_ID  - Required: Your org ID from Turnkey dashboard
 *
 * For automated deployment (optional):
 *   TURNKEY_BOOTSTRAP_PUBLIC_KEY       - Bootstrap key public part
 *   TURNKEY_BOOTSTRAP_PRIVATE_KEY_FILE - Path to bootstrap private key
 */

import { randomBytes, createHash } from 'crypto';
import {
  writeFileSync,
  readFileSync,
  existsSync,
  mkdirSync,
  chmodSync,
  readdirSync,
  unlinkSync,
  rmSync,
} from 'fs';
import { homedir, hostname } from 'os';
import { join } from 'path';
import { createInterface } from 'readline';
import { Turnkey } from '@turnkey/sdk-server';
import { p256 } from '@noble/curves/nist.js';

// =============================================================================
// Configuration
// =============================================================================

const TURNKEY_CONFIG_DIR = join(homedir(), '.config', 'turnkey', 'keys');
const ENV_FILE = '.env';
const WALLET_NAME = 'polymarket';

// =============================================================================
// Utilities
// =============================================================================

function prompt(question: string): Promise<string> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

// =============================================================================
// Secure Key Generation (P-256)
// =============================================================================

interface KeyPair {
  privateKey: string;
  publicKey: string;
}

function generateP256KeyPair(): KeyPair {
  const privateKeyBytes = randomBytes(32);
  const privateKey = privateKeyBytes.toString('hex');
  const publicKeyPoint = p256.getPublicKey(privateKeyBytes, true);
  const publicKey = Buffer.from(publicKeyPoint).toString('hex');
  return { privateKey, publicKey };
}

// =============================================================================
// Machine Identifier
// =============================================================================

function getMachineId(): string {
  const factors = [hostname(), homedir(), process.arch, process.platform].join(
    ':'
  );
  return createHash('sha256').update(factors).digest('hex').substring(0, 12);
}

function getKeyName(prefix: string = 'auto'): string {
  const machineId = getMachineId();
  const timestamp = Date.now().toString(36);
  return `${prefix}-${machineId}-${timestamp}`;
}

// =============================================================================
// Secure File Operations
// =============================================================================

function ensureConfigDir(): void {
  if (!existsSync(TURNKEY_CONFIG_DIR)) {
    mkdirSync(TURNKEY_CONFIG_DIR, { recursive: true, mode: 0o700 });
  }
}

function saveKeyPair(
  keyName: string,
  keyPair: KeyPair
): { privatePath: string; publicPath: string } {
  ensureConfigDir();

  const privatePath = join(TURNKEY_CONFIG_DIR, `${keyName}.private`);
  const publicPath = join(TURNKEY_CONFIG_DIR, `${keyName}.public`);

  writeFileSync(privatePath, keyPair.privateKey, { mode: 0o600 });
  chmodSync(privatePath, 0o600);
  writeFileSync(publicPath, keyPair.publicKey, { mode: 0o644 });

  return { privatePath, publicPath };
}

function readPrivateKeyFromFile(filePath: string): string {
  if (!existsSync(filePath)) {
    throw new Error(`Private key file not found: ${filePath}`);
  }
  return readFileSync(filePath, 'utf-8').trim();
}

// =============================================================================
// Environment File Management
// =============================================================================

function updateEnvFile(updates: Record<string, string>): void {
  let content = '';

  if (existsSync(ENV_FILE)) {
    content = readFileSync(ENV_FILE, 'utf-8');
  } else if (existsSync('.env.example')) {
    content = readFileSync('.env.example', 'utf-8');
  }

  for (const [key, value] of Object.entries(updates)) {
    const regex = new RegExp(`^#?\\s*${key}=.*$`, 'm');

    if (regex.test(content)) {
      content = content.replace(regex, `${key}=${value}`);
    } else {
      content += `\n${key}=${value}`;
    }
  }

  // Remove raw private key entries (use file paths)
  content = content.replace(/^TURNKEY_API_PRIVATE_KEY=[^F\n].*$/m, '');

  writeFileSync(ENV_FILE, content.trim() + '\n');
}

// =============================================================================
// Turnkey API Operations
// =============================================================================

async function testConnection(
  turnkey: Turnkey,
  organizationId: string
): Promise<boolean> {
  try {
    await turnkey.apiClient().getWhoami({ organizationId });
    return true;
  } catch {
    return false;
  }
}

async function registerApiKey(
  turnkey: Turnkey,
  organizationId: string,
  publicKey: string,
  keyName: string
): Promise<void> {
  const whoami = await turnkey.apiClient().getWhoami({ organizationId });

  await turnkey.apiClient().createApiKeys({
    organizationId,
    userId: whoami.userId,
    apiKeys: [
      {
        apiKeyName: keyName,
        publicKey,
        curveType: 'API_KEY_CURVE_P256',
      },
    ],
  });
}

async function getOrCreateWallet(
  turnkey: Turnkey,
  organizationId: string
): Promise<string> {
  const wallets = await turnkey.apiClient().getWallets({ organizationId });
  const existing = wallets.wallets.find((w) => w.walletName === WALLET_NAME);

  if (existing) {
    return existing.walletId;
  }

  const result = await turnkey.apiClient().createWallet({
    organizationId,
    walletName: WALLET_NAME,
    accounts: [
      {
        curve: 'CURVE_SECP256K1',
        pathFormat: 'PATH_FORMAT_BIP32',
        path: "m/44'/60'/0'/0/0",
        addressFormat: 'ADDRESS_FORMAT_ETHEREUM',
      },
    ],
  });

  return result.walletId;
}

async function getWalletAddress(
  turnkey: Turnkey,
  organizationId: string,
  walletId: string
): Promise<string> {
  const accounts = await turnkey.apiClient().getWalletAccounts({
    organizationId,
    walletId,
  });

  const ethAccount = accounts.accounts.find(
    (a) => a.addressFormat === 'ADDRESS_FORMAT_ETHEREUM'
  );

  if (!ethAccount) {
    throw new Error('No Ethereum account found in wallet');
  }

  return ethAccount.address;
}

// =============================================================================
// Setup Modes
// =============================================================================

async function initialSetup(organizationId: string): Promise<void> {
  console.log('\n=== First-Time Setup ===\n');

  // Generate key
  console.log('1. Generating API key pair...');
  const keyName = getKeyName('bootstrap');
  const keyPair = generateP256KeyPair();
  const { privatePath } = saveKeyPair(keyName, keyPair);
  console.log('   Done\n');

  // Display public key for dashboard
  console.log('2. Add this public key to Turnkey dashboard:\n');
  console.log(`   ${keyPair.publicKey}\n`);
  console.log('   Go to: https://app.turnkey.com');
  console.log('   Navigate: Users -> Your user -> API Keys -> Add\n');

  await prompt('   Press ENTER after adding the key to dashboard...');

  // Test connection
  console.log('\n3. Verifying connection...');
  const turnkey = new Turnkey({
    apiBaseUrl: 'https://api.turnkey.com',
    apiPrivateKey: keyPair.privateKey,
    apiPublicKey: keyPair.publicKey,
    defaultOrganizationId: organizationId,
  });

  if (!(await testConnection(turnkey, organizationId))) {
    console.error('   Failed - key not recognized. Please try again.');
    process.exit(1);
  }
  console.log('   Done\n');

  // Create wallet
  console.log('4. Setting up wallet...');
  const walletId = await getOrCreateWallet(turnkey, organizationId);
  const walletAddress = await getWalletAddress(turnkey, organizationId, walletId);
  console.log('   Done\n');

  // Update .env
  console.log('5. Updating .env...');
  updateEnvFile({
    TURNKEY_API_PUBLIC_KEY: keyPair.publicKey,
    TURNKEY_API_PRIVATE_KEY_FILE: privatePath,
    TURNKEY_ORGANIZATION_ID: organizationId,
    TURNKEY_WALLET_ADDRESS: walletAddress,
    // Save as bootstrap for future deployments
    TURNKEY_BOOTSTRAP_PUBLIC_KEY: keyPair.publicKey,
    TURNKEY_BOOTSTRAP_PRIVATE_KEY_FILE: privatePath,
  });
  console.log('   Done\n');

  // Summary
  console.log('='.repeat(50));
  console.log('Setup complete!\n');
  console.log(`Wallet Address: ${walletAddress}`);
  console.log(`Key File:       ${privatePath}`);
  console.log('='.repeat(50));
  console.log('\nThis key is saved as bootstrap for future deployments.');
  console.log('On new machines, just run: pnpm setup:turnkey\n');
}

async function automatedSetup(
  organizationId: string,
  bootstrapPublicKey: string,
  bootstrapPrivateKeyFile: string
): Promise<void> {
  const silent = process.argv.includes('--silent');
  const log = silent ? () => {} : console.log;

  log('\n=== Automated Setup ===\n');

  // Generate new machine-specific key
  log('1. Generating machine-specific key...');
  const keyName = getKeyName('machine');
  const keyPair = generateP256KeyPair();
  const { privatePath } = saveKeyPair(keyName, keyPair);
  log('   Done\n');

  // Connect with bootstrap credentials
  log('2. Connecting with bootstrap credentials...');
  const bootstrapPrivateKey = readPrivateKeyFromFile(bootstrapPrivateKeyFile);
  const turnkey = new Turnkey({
    apiBaseUrl: 'https://api.turnkey.com',
    apiPrivateKey: bootstrapPrivateKey,
    apiPublicKey: bootstrapPublicKey,
    defaultOrganizationId: organizationId,
  });
  log('   Done\n');

  // Register new key
  log('3. Registering machine key...');
  await registerApiKey(turnkey, organizationId, keyPair.publicKey, keyName);
  log('   Done\n');

  // Get wallet
  log('4. Getting wallet...');
  const walletId = await getOrCreateWallet(turnkey, organizationId);
  const walletAddress = await getWalletAddress(turnkey, organizationId, walletId);
  log('   Done\n');

  // Update .env
  log('5. Updating .env...');
  updateEnvFile({
    TURNKEY_API_PUBLIC_KEY: keyPair.publicKey,
    TURNKEY_API_PRIVATE_KEY_FILE: privatePath,
    TURNKEY_ORGANIZATION_ID: organizationId,
    TURNKEY_WALLET_ADDRESS: walletAddress,
  });
  log('   Done\n');

  // Clear sensitive data
  keyPair.privateKey = '';

  log('='.repeat(50));
  log('Setup complete!\n');
  log(`Wallet Address: ${walletAddress}`);
  log(`Key Name:       ${keyName}`);
  log('='.repeat(50));
  log('\nNext: pnpm run health\n');
}

// =============================================================================
// Cleanup
// =============================================================================

function clearEnvTurnkeyVars(): void {
  if (!existsSync(ENV_FILE)) return;

  let content = readFileSync(ENV_FILE, 'utf-8');

  const varsToComment = [
    'TURNKEY_API_PUBLIC_KEY',
    'TURNKEY_API_PRIVATE_KEY_FILE',
    'TURNKEY_API_PRIVATE_KEY',
    'TURNKEY_WALLET_ADDRESS',
    'TURNKEY_BOOTSTRAP_PUBLIC_KEY',
    'TURNKEY_BOOTSTRAP_PRIVATE_KEY_FILE',
  ];

  for (const varName of varsToComment) {
    const regex = new RegExp(`^${varName}=.*$`, 'gm');
    content = content.replace(regex, `# ${varName}=`);
  }

  writeFileSync(ENV_FILE, content);
}

async function cleanupKeys(): Promise<void> {
  console.log('\n=== Turnkey Cleanup ===\n');

  // Check if directory exists
  if (!existsSync(TURNKEY_CONFIG_DIR)) {
    console.log('No keys found. Nothing to clean up.\n');
    return;
  }

  // List all key files
  const files = readdirSync(TURNKEY_CONFIG_DIR);
  const keyFiles = files.filter((f) => f.endsWith('.private') || f.endsWith('.public'));

  if (keyFiles.length === 0) {
    console.log('No keys found. Nothing to clean up.\n');
    return;
  }

  // Group by key name
  const keyNames = [...new Set(keyFiles.map((f) => f.replace(/\.(private|public)$/, '')))];

  console.log(`Found ${keyNames.length} key(s) in ${TURNKEY_CONFIG_DIR}:\n`);
  for (const name of keyNames) {
    console.log(`  - ${name}`);
  }

  console.log('\nThis will:');
  console.log('  1. Delete all local key files');
  console.log('  2. Clear Turnkey variables from .env');
  console.log('\nNote: Keys registered in Turnkey dashboard must be removed manually at:');
  console.log('      https://app.turnkey.com -> Users -> API Keys\n');

  const confirm = await prompt('Type "yes" to confirm cleanup: ');

  if (confirm.toLowerCase() !== 'yes') {
    console.log('\nCleanup cancelled.\n');
    return;
  }

  // Delete key files
  console.log('\nDeleting key files...');
  for (const file of keyFiles) {
    const filePath = join(TURNKEY_CONFIG_DIR, file);
    try {
      unlinkSync(filePath);
    } catch {
      // Ignore errors
    }
  }

  // Try to remove the keys directory if empty
  try {
    const remaining = readdirSync(TURNKEY_CONFIG_DIR);
    if (remaining.length === 0) {
      rmSync(TURNKEY_CONFIG_DIR, { recursive: true });
    }
  } catch {
    // Ignore errors
  }

  // Clear .env
  console.log('Clearing .env...');
  clearEnvTurnkeyVars();

  console.log('\nCleanup complete!\n');
  console.log('Remember to remove API keys from Turnkey dashboard:');
  console.log('https://app.turnkey.com -> Users -> API Keys\n');
}

// =============================================================================
// Main
// =============================================================================

async function main(): Promise<void> {
  try {
    // Handle --clean flag
    if (process.argv.includes('--clean')) {
      await cleanupKeys();
      return;
    }

    // Get organization ID
    let organizationId = process.env.TURNKEY_ORGANIZATION_ID;

    if (!organizationId) {
      console.log('\nTurnkey Setup\n');
      organizationId = await prompt(
        'Enter your Organization ID (from https://app.turnkey.com): '
      );
    }

    if (!organizationId) {
      console.error('Organization ID is required');
      process.exit(1);
    }

    // Check for bootstrap credentials
    const bootstrapPublicKey = process.env.TURNKEY_BOOTSTRAP_PUBLIC_KEY;
    const bootstrapPrivateKeyFile = process.env.TURNKEY_BOOTSTRAP_PRIVATE_KEY_FILE;

    if (bootstrapPublicKey && bootstrapPrivateKeyFile) {
      // Automated mode
      await automatedSetup(
        organizationId,
        bootstrapPublicKey,
        bootstrapPrivateKeyFile
      );
    } else {
      // Interactive first-time setup
      await initialSetup(organizationId);
    }
  } catch (error) {
    console.error(
      '\nSetup failed:',
      error instanceof Error ? error.message : error
    );
    process.exit(1);
  }
}

main();
