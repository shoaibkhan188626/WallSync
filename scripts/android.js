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

    launchScrcpy(device);

    launchReactNative(device);
  } catch (error) {
    console.error(`\nERROR: ${error.message}\n`);
    process.exitCode = 1;
  }
}

main();
