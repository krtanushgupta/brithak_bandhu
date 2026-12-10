import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  cleanEnvValue,
  formatStartupConfigLines,
  validateStartupConfig,
} from '../src/config/env.ts';

async function run() {
  console.log('Running Bhritak Bandhu environment & startup configuration verification suite...\n');

  // 1. Placeholder strings are rejected as unconfigured
  assert.equal(cleanEnvValue(''), '');
  assert.equal(cleanEnvValue('   '), '');
  assert.equal(cleanEnvValue('MY_AGNES_API_KEY'), '');
  assert.equal(cleanEnvValue('YOUR_TWILIO_TOKEN'), '');
  assert.equal(cleanEnvValue('<REPLACE_ME>'), '');
  assert.equal(cleanEnvValue('  real-config-value  '), 'real-config-value');
  console.log('✓ Test 1: Placeholder and blank environment values are rejected cleanly');

  // 2. Razorpay is strictly optional when RAZORPAY_ROUTE_ENABLED=false
  const reportOptionalRazorpay = validateStartupConfig(
    {
      VITE_FIREBASE_API_KEY: 'web-key-1',
      VITE_FIREBASE_AUTH_DOMAIN: 'example.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'proj-1',
      VITE_FIREBASE_APP_ID: '1:123:web:abc',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '123456',
      TWILIO_ACCOUNT_SID: 'AC_TEST_SENTINEL',
      TWILIO_AUTH_TOKEN: 'TOKEN_SENTINEL_SECRET',
      TWILIO_VERIFY_SERVICE_SID: 'VA_TEST_SENTINEL',
      TWILIO_FROM_NUMBER: '+15550001111',
      AGNES_API_KEY: 'AGNES_SENTINEL_SECRET',
      RAZORPAY_ROUTE_ENABLED: 'false',
    },
    {},
  );

  assert.equal(reportOptionalRazorpay.firebaseWeb.configured, true);
  assert.equal(reportOptionalRazorpay.firebaseWeb.source, 'env');
  assert.equal(reportOptionalRazorpay.twilioVerify.configured, true);
  assert.equal(reportOptionalRazorpay.twilioSms.configured, true);
  assert.equal(reportOptionalRazorpay.agnesAi.configured, true);
  assert.equal(reportOptionalRazorpay.razorpay.routeEnabled, false);
  assert.equal(reportOptionalRazorpay.razorpay.optional, true);
  assert.deepEqual(reportOptionalRazorpay.razorpay.requiredMissingVars, []);
  console.log('✓ Test 2: Missing Razorpay credentials stay optional when RAZORPAY_ROUTE_ENABLED=false');

  // 3. Razorpay Route enabled validates required server variables cleanly
  const reportRouteEnabledMissing = validateStartupConfig(
    {
      RAZORPAY_ROUTE_ENABLED: 'true',
      RAZORPAY_KEY_ID: 'rzp_test_sentinel',
    },
    {},
  );
  assert.equal(reportRouteEnabledMissing.razorpay.routeEnabled, true);
  assert.equal(reportRouteEnabledMissing.razorpay.optional, false);
  assert.equal(reportRouteEnabledMissing.razorpay.configured, false);
  assert.deepEqual(reportRouteEnabledMissing.razorpay.requiredMissingVars, [
    'RAZORPAY_KEY_SECRET',
    'RAZORPAY_WEBHOOK_SECRET',
  ]);
  console.log('✓ Test 3: RAZORPAY_ROUTE_ENABLED=true flags missing required Razorpay variables');

  // 4. Startup log output NEVER leaks any environment variable values
  const secretEnv = {
    VITE_FIREBASE_API_KEY: 'SECRET_FB_API_KEY_9911',
    VITE_FIREBASE_AUTH_DOMAIN: 'SECRET_AUTH_DOMAIN_9911',
    VITE_FIREBASE_PROJECT_ID: 'SECRET_PROJECT_ID_9911',
    VITE_FIREBASE_APP_ID: 'SECRET_APP_ID_9911',
    VITE_FIREBASE_MESSAGING_SENDER_ID: 'SECRET_SENDER_9911',
    TWILIO_ACCOUNT_SID: 'SECRET_TWILIO_SID_9911',
    TWILIO_AUTH_TOKEN: 'SECRET_TWILIO_AUTH_9911',
    TWILIO_VERIFY_SERVICE_SID: 'SECRET_VERIFY_SID_9911',
    TWILIO_FROM_NUMBER: '+15559911000',
    AGNES_API_KEY: 'SECRET_AGNES_KEY_9911',
    RAZORPAY_KEY_ID: 'SECRET_RZP_ID_9911',
    RAZORPAY_KEY_SECRET: 'SECRET_RZP_KEY_9911',
    RAZORPAY_WEBHOOK_SECRET: 'SECRET_RZP_WEBHOOK_9911',
    RAZORPAY_ROUTE_ENABLED: 'true',
  };
  const formattedLines = formatStartupConfigLines(validateStartupConfig(secretEnv, {})).join('\n');
  for (const val of Object.values(secretEnv)) {
    if (val === 'true') continue;
    assert.equal(
      formattedLines.includes(val),
      false,
      `Startup log must never leak secret value (${val})`,
    );
  }
  console.log('✓ Test 4: Startup configuration report prints variable names only and never leaks values');

  // 5. Missing Firebase web config reports only exact VITE_FIREBASE_* names when bundled config is empty
  const reportMissingAll = validateStartupConfig({}, {});
  assert.equal(reportMissingAll.firebaseWeb.configured, false);
  assert.deepEqual(reportMissingAll.firebaseWeb.missingVars, [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_APP_ID',
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
  ]);
  assert.deepEqual(reportMissingAll.twilioVerify.missingVars, [
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_VERIFY_SERVICE_SID',
  ]);
  assert.deepEqual(reportMissingAll.twilioSms.missingVars, [
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_FROM_NUMBER',
  ]);
  console.log('✓ Test 5: Missing Firebase and Twilio Verify/SMS variables are identified accurately by name');

  // 6. .env.example contains no Supabase, no Firebase Admin keys, and no fake credential strings
  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf-8');
  assert.equal(/SUPABASE/i.test(envExample), false, '.env.example must not include unused Supabase vars');
  assert.equal(
    /FIREBASE_PRIVATE_KEY|FIREBASE_CLIENT_EMAIL|GOOGLE_APPLICATION_CREDENTIALS/i.test(envExample),
    false,
    '.env.example must not include unused Firebase Admin credentials',
  );
  assert.equal(
    /MY_GEMINI_API_KEY|MY_APP_URL/i.test(envExample),
    false,
    '.env.example must not contain fake credential placeholders',
  );
  assert.equal(
    /FREELLMAPI_/i.test(envExample),
    false,
    '.env.example must not include unused FREELLMAPI_* vars',
  );
  assert.equal(
    /RAZORPAY_/i.test(envExample),
    false,
    '.env.example must not prompt for unused optional RAZORPAY_* vars',
  );
  assert.equal(
    /GEMINI_API_KEY=/i.test(envExample),
    false,
    '.env.example must not prompt for GEMINI_API_KEY after switching to official Agnes AI API',
  );
  assert.equal(envExample.includes('AGNES_API_KEY='), true);
  assert.equal(envExample.includes('VITE_FIREBASE_API_KEY='), true);
  assert.equal(envExample.includes('VITE_FIREBASE_AUTH_DOMAIN='), true);
  assert.equal(envExample.includes('VITE_FIREBASE_PROJECT_ID='), true);
  assert.equal(envExample.includes('VITE_FIREBASE_APP_ID='), true);
  assert.equal(envExample.includes('VITE_FIREBASE_MESSAGING_SENDER_ID='), true);
  assert.equal(envExample.includes('TWILIO_ACCOUNT_SID='), true);
  assert.equal(envExample.includes('TWILIO_AUTH_TOKEN='), true);
  assert.equal(envExample.includes('TWILIO_VERIFY_SERVICE_SID='), true);
  console.log('✓ Test 6: .env.example lists only active MVP variables (zero Supabase, FreeLLMAPI, Razorpay, or fake keys)');

  console.log('\nAll 6 environment & startup configuration tests PASSED.');
}

run().catch((err) => {
  console.error('Environment configuration test failed:', err);
  process.exit(1);
});
