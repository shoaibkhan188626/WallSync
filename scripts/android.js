const { spawn, execFileSync } = require('child_process');

// --------------------------------------------------
// ADB UTILITIES
// --------------------------------------------------

function adb(args, timeout = 10000) {
  return execFileSync('adb', args, {
    encoding: 'utf8',
    timeout,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

// --------------------------------------------------
// GET CONNECTED DEVICES
// --------------------------------------------------

function getDevices() {
  const output = adb(['devices']);

  return output
    .split(/\r?\n/)
    .slice(1)
    .map(line => line.trim().split(/\s+/))
    .filter(parts => parts.length >= 2 && parts[1] === 'device')
    .map(([id]) => id);
}

// --------------------------------------------------
// DISCOVER WIRELESS DEVICES THROUGH mDNS
// --------------------------------------------------

function discoverWirelessDevice() {
  console.log('\nSearching for wireless Android devices...');

  try {
    const output = adb(['mdns', 'services']);

    const services = output.split(/\r?\n/);

    for (const service of services) {
      if (!service.includes('_adb-tls-connect._tcp')) {
        continue;
      }

      const match = service.match(/(\d{1,3}(?:\.\d{1,3}){3}):(\d+)/);

      if (!match) continue;

      const address = `${match[1]}:${match[2]}`;

      console.log(`Found wireless device: ${address}`);
      console.log('Connecting...');

      try {
        const result = adb(['connect', address]);

        console.log(result);

        const devices = getDevices();

        if (devices.includes(address)) {
          return address;
        }
      } catch (error) {
        console.log(`Connection failed: ${address}`);
      }
    }
  } catch (error) {
    console.log('Wireless mDNS discovery failed.');
    console.log(error.message);
  }

  return null;
}

// --------------------------------------------------
// SELECT ANDROID DEVICE
// --------------------------------------------------

function selectDevice() {
  console.log('\nChecking Android devices...\n');

  const devices = getDevices();

  // USB HAS PRIORITY
  const usbDevice = devices.find(device => !device.includes(':'));

  if (usbDevice) {
    console.log(`USB device selected: ${usbDevice}`);
    return usbDevice;
  }

  // CHECK EXISTING WIRELESS CONNECTION
  const wirelessDevice = devices.find(device => device.includes(':'));

  if (wirelessDevice) {
    console.log(`Wireless device selected: ${wirelessDevice}`);
    return wirelessDevice;
  }

  // DISCOVER AND CONNECT WIRELESSLY
  const discoveredDevice = discoverWirelessDevice();

  if (discoveredDevice) {
    console.log(`Wireless device selected: ${discoveredDevice}`);
    return discoveredDevice;
  }

  throw new Error(
    'No Android device found. Connect through USB or enable Wireless Debugging.',
  );
}

// --------------------------------------------------
// SET UP PORT FORWARDING
// --------------------------------------------------

// The app talks to the local backend at 127.0.0.1:8787 in dev
// (src/config/api.js) and Metro on 8081. adb reverse makes the
// phone's localhost reach this machine, so no manual
// `adb reverse tcp:8787 tcp:8787` is needed each session.
const REVERSE_PORTS = [
  { port: 8787, label: 'backend' },
  { port: 8081, label: 'Metro' },
];

function setupPortForwarding(device) {
  const forwarded = [];
  const failed = [];

  for (const { port, label } of REVERSE_PORTS) {
    try {
      adb(['-s', device, 'reverse', `tcp:${port}`, `tcp:${port}`]);
      forwarded.push(`${port} (${label})`);
    } catch (error) {
      failed.push({ port, label });
    }
  }

  if (forwarded.length > 0) {
    console.log(`Port forwarding: ${forwarded.join(', ')}`);
  }

  // Non-fatal: wireless quirks shouldn't block the build. The app
  // will just fail to reach the backend/Metro until forwarded.
  for (const { port, label } of failed) {
    console.warn(
      `WARNING: adb reverse failed for ${port} (${label}). ` +
        `Run it manually if the app can't connect:\n` +
        `  adb -s ${device} reverse tcp:${port} tcp:${port}`,
    );
  }
}

// --------------------------------------------------
// LAUNCH SCRCPY
// --------------------------------------------------

function launchScrcpy(device) {
  console.log('\nLaunching scrcpy...\n');

  const scrcpy = spawn('scrcpy', ['-s', device], {
    stdio: 'inherit',
  });

  scrcpy.on('error', error => {
    console.error('Failed to launch scrcpy:', error.message);
  });

  scrcpy.on('exit', code => {
    console.log(`scrcpy exited with code: ${code}`);
  });

  return scrcpy;
}

// --------------------------------------------------
// LAUNCH REACT NATIVE
// --------------------------------------------------

function launchReactNative(device) {
  console.log('\nStarting React Native Android build...\n');

  const android = spawn(
    'npx',
    ['react-native', 'run-android', '--active-arch-only', '--device', device],
    {
      stdio: 'inherit',
      shell: true,
    },
  );

  android.on('error', error => {
    console.error('React Native launch failed:', error.message);
  });

  android.on('exit', code => {
    console.log(`\nReact Native exited with code: ${code}`);
  });

  return android;
}

// --------------------------------------------------
// MAIN
// --------------------------------------------------

function main() {
  try {
    const device = selectDevice();

    console.log('\n--------------------------------');
    console.log(`Selected device: ${device}`);
    console.log('--------------------------------\n');

    setupPortForwarding(device);

    launchScrcpy(device);

    launchReactNative(device);
  } catch (error) {
    console.error(`\nERROR: ${error.message}\n`);
    process.exitCode = 1;
  }
}

main();
