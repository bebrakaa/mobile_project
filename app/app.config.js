import { AndroidConfig, withAndroidManifest } from 'expo/config-plugins';

export default ({ config }) => {
  const googleServicesFile = process.env.ROAD_MONITOR_GOOGLE_SERVICES_FILE;
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  return withAndroidManifest({
    ...config,
    android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : {}) },
    ...(projectId ? { extra: { ...config.extra, eas: { ...config.extra?.eas, projectId } } } : {}),
    plugins: config.plugins.map(plugin => Array.isArray(plugin) && plugin[0] === 'expo-build-properties'
      ? ['expo-build-properties', { android: { usesCleartextTraffic: process.env.ROAD_MONITOR_LOCAL_BUILD === '1' } }]
      : plugin),
  }, result => {
    const manifest = result.modResults.manifest;
    const permissions = manifest['uses-permission'] ??= [];
    const legacyCameraPermission = 'android.permission.WRITE_EXTERNAL_STORAGE';
    const attributes = {
      'android:name': legacyCameraPermission,
      'android:maxSdkVersion': '28',
      'tools:replace': 'android:maxSdkVersion',
    };
    // Expo ImagePicker requests this permission before launching the camera on Android 7–9.
    const existing = permissions.find(permission => permission.$['android:name'] === legacyCameraPermission);
    if (existing) Object.assign(existing.$, attributes);
    else permissions.push({ $: attributes });
    manifest.$['xmlns:tools'] ??= 'http://schemas.android.com/tools';

    // Keep Expo's camera and gallery launchers registered through display changes.
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(result.modResults);
    const changes = activity.$['android:configChanges']?.split('|') ?? [];
    activity.$['android:configChanges'] = [...new Set([...changes, 'fontScale', 'density'])].join('|');
    return result;
  });
};
